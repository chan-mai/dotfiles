# Rust

本ドキュメントではaxum 0.8を対象として実装方針を解説し、actix-webとの差分は末尾に記載します。

## 方針

- ドメインレイヤはカタログ定義の`AppError`(`thiserror`)を返却します。中間レイヤでは`anyhow::Context`の`.context()`または`#[source]`による原因の連結のみを実施します。
- ハンドラの戻り値は`Result<T, ApiError>`に統一し、`ApiError`は任意のエラーを格納する薄いラッパとして定義します。
- `IntoResponse`の実装内では射影を行いません。`IntoResponse`ではリクエストへアクセスできずリクエストIDや開示先(audience)を参照できないため、射影処理は単一のミドルウェアへ集約します。
- 原因チェーンから`AppError`を検索し、該当するエラーが存在しない場合は常に`internal.unexpected`を返却します。
- 内部コードおよび原因チェーンは`tracing`へのログ出力に限定し、外部へは`instance`(リクエストID)のみを返却します。

## ドメインエラーの型

```rust
// src/apperr/codes.rs(カタログから生成)
use std::fmt;

/// カタログ定義コード, codesモジュール外から生成不可
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Code(&'static str);

impl Code {
    pub const fn as_str(self) -> &'static str {
        self.0
    }
}

impl fmt::Display for Code {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}

pub const VALIDATION_FAILED: Code = Code("validation.failed");
pub const VALIDATION_TOO_LONG: Code = Code("validation.too_long");
// ...
```

```rust
// src/apperr.rs
use std::collections::BTreeMap;
use serde_json::Value;
use codes::Code;

/// カタログ定義ドメインエラー, codeは内部コード
#[derive(Debug, thiserror::Error)]
#[error("{code}")]
pub struct AppError {
    pub code: Code,
    pub params: BTreeMap<&'static str, Value>,
    pub fields: Vec<FieldError>,
    #[source]
    pub source: Option<Box<dyn std::error::Error + Send + Sync>>,
}

/// フィールド単位エラー, pointerはボディ基準JSON Pointer
#[derive(Debug, Clone)]
pub struct FieldError {
    pub code: Code,
    pub pointer: String,
    pub params: BTreeMap<&'static str, Value>,
}

impl AppError {
    pub fn new(code: Code) -> Self {
        Self { code, params: BTreeMap::new(), fields: Vec::new(), source: None }
    }

    pub fn with_source(mut self, e: impl std::error::Error + Send + Sync + 'static) -> Self {
        self.source = Some(Box::new(e));
        self
    }

    pub fn validation_failed(fields: Vec<FieldError>) -> Self {
        Self { fields, ..Self::new(codes::VALIDATION_FAILED) }
    }
}
```

`Code`型, コード定数(`codes::VALIDATION_FAILED`など), 型付きコンストラクタ(`AppError::too_long(pointer, max)`など)はカタログから`build.rs`または外部ジェネレータで自動生成します。`Code`はフィールドがprivateなnewtypeであり、値を生成できる箇所は生成された`codes`モジュール内に限定されます。`AppError::new`の引数は`Code`型であるため、カタログにないコード(`AppError::new("foo.bar")`のような文字列リテラルを含む)を指定するとコンパイルエラーが発生します。

## ハンドラの戻り値の型

```rust
// src/http/error.rs
use std::sync::Arc;
use axum::{http::StatusCode, response::{IntoResponse, Response}};

/// ハンドラ共通エラー型, 任意エラー格納
#[derive(Debug)]
pub struct ApiError(pub anyhow::Error);

impl<E: Into<anyhow::Error>> From<E> for ApiError {
    fn from(e: E) -> Self {
        Self(e.into())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        // 射影はミドルウェア実行, ここではエラー格納のみ
        let mut res = StatusCode::INTERNAL_SERVER_ERROR.into_response();
        res.extensions_mut().insert(Arc::new(self));
        res
    }
}
```

- `ApiError`自体には`std::error::Error`を実装しません。実装すると`From<E>`のブランケット実装が標準ライブラリの`From<T> for T`と衝突します。
- `AppError`へ直接`IntoResponse`を実装しません。ミドルウェアを経由しない経路が発生し、射影処理が二重管理となります。
- ミドルウェアの適用が漏れた場合でもクライアントへ空のHTTP 500レスポンスが返却されるにとどまり、内部情報は漏洩しません。

ハンドラ内では`?`演算子を使用してエラーを返却できます。

```rust
async fn create_post(
    State(app): State<AppState>,
    ValidJson(input): ValidJson<PostInput>,
) -> Result<(StatusCode, Json<Post>), ApiError> {
    let post = app.posts.create(input).await.context("create post")?;
    Ok((StatusCode::CREATED, Json(post)))
}
```

## 境界のミドルウェア

```rust
// src/http/problem.rs
use axum::{extract::Request, middleware::Next, response::Response};
use tower_http::request_id::RequestId;

/// API境界, 格納エラーをproblem+jsonへ射影
pub async fn problem_layer(req: Request, next: Next) -> Response {
    let request_id = req
        .extensions()
        .get::<RequestId>()
        .and_then(|id| id.header_value().to_str().ok())
        .map(str::to_owned)
        .unwrap_or_default();
    let audience = Audience::from_request(&req);

    let mut res = next.run(req).await;
    let Some(err) = res.extensions_mut().remove::<Arc<ApiError>>() else {
        return res;
    };

    let mut p = to_problem(&err.0, audience);
    p.instance = Some(format!("urn:request:{request_id}"));

    tracing::error!(
        request_id = %request_id,
        internal_code = ?internal_code_of(&err.0),
        public_code = %p.code,
        error = %format_args!("{:#}", err.0),
        "request failed",
    );
    p.into_response()
}

/// 原因チェーンからドメインエラー探索, 公開エラーへ射影
fn to_problem(err: &anyhow::Error, audience: Audience) -> Problem {
    match err.chain().find_map(|e| e.downcast_ref::<AppError>()) {
        Some(ae) => catalog::project(ae, audience), // public_as適用, 非公開params除去
        None => catalog::internal(),                 // カタログ外エラー時常にinternal.unexpected
    }
}

fn internal_code_of(err: &anyhow::Error) -> Option<&'static str> {
    err.chain().find_map(|e| e.downcast_ref::<AppError>()).map(|ae| ae.code.as_str())
}
```

`anyhow::Error::chain()`は`.context()`で付与した文脈も含めて外側から順に走査するため、`AppError`が内側にラップされていても検出されます。最初に一致したエラーを採用する仕様のため、アダプタで上流エラーを`AppError`へ変換した場合は外側の`AppError`が優先されます。

## レスポンス型

```rust
use axum::{http::{header, StatusCode}, Json};
use serde::Serialize;

/// RFC 9457形式, code/params/errors拡張
#[derive(Debug, Serialize)]
pub struct Problem {
    #[serde(rename = "type")]
    pub type_: String,
    pub status: u16,
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance: Option<String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<&'static str, Value>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub errors: Vec<FieldProblem>,
}

impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (status, [(header::CONTENT_TYPE, "application/problem+json")], Json(self)).into_response()
    }
}
```

`Json`が付与する`application/json`はタプルのヘッダ定義によって上書きされます。

## ルータの組み立て

```rust
use axum::{middleware, Router};
use tower_http::{
    catch_panic::CatchPanicLayer,
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
};

let x_request_id = HeaderName::from_static("x-request-id");

let app = Router::new()
    .route("/api/posts", post(create_post))
    .fallback(|| async { ApiError::from(AppError::new(codes::HTTP_NOT_FOUND)) })
    .method_not_allowed_fallback(|| async { ApiError::from(AppError::new(codes::HTTP_METHOD_NOT_ALLOWED)) })
    // panicもApiError格納, problem_layerで射影
    .layer(CatchPanicLayer::custom(|payload: Box<dyn std::any::Any + Send>| {
        let msg = payload
            .downcast_ref::<&str>().map(|s| s.to_string())
            .or_else(|| payload.downcast_ref::<String>().cloned())
            .unwrap_or_default();
        ApiError(anyhow::anyhow!("panic: {msg}")).into_response()
    }))
    .layer(middleware::from_fn(problem_layer))
    .layer(PropagateRequestIdLayer::new(x_request_id.clone()))
    .layer(SetRequestIdLayer::new(x_request_id, MakeRequestUuid))
    .with_state(state);
```

- axumの`.layer()`は後に記述したミドルウェアほど外側に配置されます。`SetRequestIdLayer`を`problem_layer`より外側に配置しない場合、`problem_layer`内でリクエストIDを取得できません。
- `CatchPanicLayer`は`problem_layer`より内側に配置し、panic発生時も同一の射影経路を経由させます。
- `method_not_allowed_fallback`はaxumのバージョンによって提供の有無が異なるため、使用中のバージョンの公式ドキュメントで確認してください。

## リクエストボディとバリデーション

`axum::Json`の`JsonRejection`を無加工で返却すると、serdeのエラー文字列がレスポンスに含まれます。ボディの抽出とバリデーションを単一のextractorへ統合し、rejectionをカタログのコードへ変換します。

```rust
// src/http/extract.rs
use axum::{extract::{FromRequest, Request, rejection::JsonRejection}, Json};
use serde::de::DeserializeOwned;
use validator::Validate;

/// デシリアライズと検証, 失敗時カタログコードへ変換
pub struct ValidJson<T>(pub T);

impl<S, T> FromRequest<S> for ValidJson<T>
where
    S: Send + Sync,
    T: DeserializeOwned + Validate,
{
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let Json(value) = Json::<T>::from_request(req, state).await.map_err(map_rejection)?;
        value
            .validate()
            .map_err(|e| AppError::validation_failed(field_errors(&e)))?;
        Ok(Self(value))
    }
}

// rejection種別変換, 元エラーはsource保持
fn map_rejection(r: JsonRejection) -> AppError {
    let code = match &r {
        JsonRejection::MissingJsonContentType(_) => codes::HTTP_UNSUPPORTED_MEDIA_TYPE,
        JsonRejection::JsonSyntaxError(_) => codes::VALIDATION_MALFORMED_BODY,
        JsonRejection::JsonDataError(_) => codes::VALIDATION_FAILED,
        _ => codes::VALIDATION_MALFORMED_BODY,
    };
    AppError::new(code).with_source(r)
}
```

- axum 0.8では`FromRequest`がネイティブの`async fn in trait`で定義されているため、`#[async_trait]`は不要です。
- `JsonDataError`(型の不一致, 必須フィールドの欠落)へ`pointer`を付与したい場合は`Json`の代わりに`Bytes`でリクエストボディを受信します。その後`serde_path_to_error`でデシリアライズし、エラーのパスをJSON Pointerへ変換します。

### validatorのエラーの変換

`validator`の`ValidationError`は`code`と`params`を保持します。`length`は1つの検証ルールで最小値と最大値の両方を扱い、既定の`code`が`length`であるため、`code`だけでは長さが不足したのか超過したのかを区別できません。同じフィールドに`length`を2回指定して`code`を分ける書き方は、`validator`のderiveマクロでコンパイルエラーになります。そのため、`length`は1つにまとめて宣言し、変換関数で入力値の長さと`max`を比較して`validation.too_long`と`validation.too_short`のいずれかへ変換します。

```rust
#[derive(Deserialize, Validate)]
pub struct PostInput {
    #[validate(length(min = 1, max = 140))]
    pub title: String,
    #[validate(email(code = "email"))]
    pub author_email: String,
    #[validate(nested)]
    pub tags: Vec<TagInput>,
}
```

```rust
use serde_json::Value;
use validator::{ValidationError, ValidationErrors, ValidationErrorsKind};

/// ネスト走査, JSON Pointer付きエラーへ変換
fn field_errors(errs: &ValidationErrors) -> Vec<FieldError> {
    let mut out = Vec::new();
    walk(errs, String::new(), &mut out);
    out
}

fn walk(errs: &ValidationErrors, prefix: String, out: &mut Vec<FieldError>) {
    for (field, kind) in errs.errors() {
        let pointer = format!("{prefix}/{field}");
        match kind {
            ValidationErrorsKind::Field(list) => {
                out.extend(list.iter().map(|e| map_validator_error(&pointer, e)));
            }
            ValidationErrorsKind::Struct(inner) => walk(inner, pointer, out),
            ValidationErrorsKind::List(items) => {
                for (i, inner) in items {
                    walk(inner, format!("{pointer}/{i}"), out);
                }
            }
        }
    }
}

// validatorコード変換, paramsは許可キー限定
fn map_validator_error(pointer: &str, e: &ValidationError) -> FieldError {
    let (code, keys): (Code, &[(&str, &'static str)]) = match e.code.as_ref() {
        "length" if exceeds_max(e) => (codes::VALIDATION_TOO_LONG, &[("max", "max")]),
        "length" => (codes::VALIDATION_TOO_SHORT, &[("min", "min")]),
        "email" => (codes::VALIDATION_EMAIL, &[]),
        _ => (codes::VALIDATION_INVALID, &[]),
    };
    let params = keys
        .iter()
        .filter_map(|(src, dst)| e.params.get(*src).map(|v| (*dst, v.clone())))
        .collect();
    FieldError { code, pointer: pointer.to_owned(), params }
}

// valueは判定のみ, paramsへ非転記
fn exceeds_max(e: &ValidationError) -> bool {
    let len = match e.params.get("value") {
        Some(Value::String(s)) => s.chars().count(),
        Some(Value::Array(a)) => a.len(),
        _ => return false,
    };
    e.params.get("max").and_then(|m| m.as_u64()).is_some_and(|max| len as u64 > max)
}
```

- `validator`の`params`には入力値そのものが`value`キーとして格納されます。パスワードやトークンの漏洩を防ぐため、許可したキーのみを`params`へ転記します。
- 長さの判定には`params`の`value`キー(入力値)を使用します。`value`は判定にだけ使用し、レスポンスの`params`へは転記しません。
- `ValidationError.message`はクライアント側で使用しないため設定しません。
- `errors()`のキー型は`validator`のバージョンによって`&'static str`と`Cow<'static, str>`で異なりますが、`format!`マクロの引数として扱う限り影響はありません。

## 外部依存のエラー

上流APIのクライアント(`reqwest`など)が発生させたエラーは、クライアントをラップするアダプタ内で一度のみ`AppError`へ変換します。`reqwest::Error`の`Display`実装にはクエリ文字列を含むURLが出力されるため、`detail`には設定しません。

```rust
// 上流エラー変換, 元エラーはsource保持
fn map_upstream(e: reqwest::Error) -> AppError {
    let code = if e.is_timeout() {
        codes::REGISTRY_UPSTREAM_TIMEOUT
    } else {
        codes::REGISTRY_UPSTREAM_FAILED
    };
    AppError::new(code).with_source(e)
}
```

カタログ側で`registry.upstream_timeout`に対し`public_as: internal.unavailable`を指定しておくと、外部へはHTTP 503エラーのみが開示されます。

## actix-webとの差分

- `ResponseError::error_response`もaxumと同様にリクエストへアクセスできないため、射影処理はミドルウェアで実施します。
- `actix_web::middleware::from_fn`(actix-web 4.9以降)のミドルウェア内で`res.response().error()`から`actix_web::Error`を取得し、`as_error::<ApiError>()`でダウンキャストしたうえで射影します。
- `ApiError`に対する`ResponseError`実装はHTTP 500ステータスと空のレスポンスボディの返却に限定します。
- actix-webの`ResponseError`トレイトは、実装する型に`Debug`と`Display`を要求します。そのため`ApiError`には`Display`を実装し、`std::error::Error`は実装しない方針をaxumと同じく維持します。

## 参考

- axum error handling: https://docs.rs/axum/latest/axum/error_handling/index.html
- axum anyhow-error-response example: https://github.com/tokio-rs/axum/tree/main/examples/anyhow-error-response
- tower-http request_id / catch_panic: https://docs.rs/tower-http/latest/tower_http/
- validator: https://docs.rs/validator/latest/validator/
- anyhow::Error::chain: https://docs.rs/anyhow/latest/anyhow/struct.Error.html#method.chain
