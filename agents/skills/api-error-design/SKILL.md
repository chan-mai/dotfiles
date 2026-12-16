---
name: api-error-design
description: HTTP APIのエラーレスポンスを設計, 実装, レビューする際のガイドライン(Go, TypeScript(Nuxt, Next.js), Python(FastAPI, DRF), PHP(Laravel, Symfony), Rust(axum, actix-web)の実装例を含む)
---

# APIエラー設計

本ドキュメントは言語に依存しないエラー設計の方針を定義します。言語およびフレームワーク別の実装は対象の技術スタックに応じて以下の参照ドキュメントを確認してください。

| ファイル | 内容 |
|---|---|
| `references/catalog.example.yaml` | エラーカタログの例(公開指定, `public_as`, 開示先ごとの指定) |
| `references/go.md` | Go(`net/http`系): `errors.As`による境界での射影 |
| `references/typescript-client.md` | TypeScriptクライアント共通: カタログ由来の型定義, 未知コードの扱い, `formatError` |
| `references/nuxt.md` | Nuxt 4(Nitro/h3): APIルートのラッパ, `$fetch`での受信処理 |
| `references/nextjs.md` | Next.js App Router: Route Handlers, Server Actions, 本番環境でのエラーメッセージの制御 |
| `references/python.md` | FastAPI(Pydanticのエラー変換), Django REST framework |
| `references/php.md` | Laravel(`withExceptions`), Symfony(`kernel.exception`, Validator) |
| `references/rust.md` | axum 0.8(`IntoResponse`とミドルウェアによる射影, validator), actix-webとの差分 |

## 前提となる方針

- 表示文言はクライアント側の責務として限定的に管理します。サーバはエラー識別子(`code`)とパラメータ(`params`)のみを返却します。
- `code`をi18nキーおよび分岐判定に使用する唯一の識別子として定義し、コード定義と文言定義の二重管理を防止します。
- エラー定義はエラーカタログの1か所へ集約します。サーバ側コード, クライアント型定義, i18n検証ルールはこのカタログから自動生成します。
- 正常系と異常系でレスポンスエンベロープを共通化しません。フォーマットを統一する対象は異常系どうし(単発API, バッチ処理の各アイテム, 非同期ジョブ, Webhook)に限定します。

## 正常系と異常系の扱い

- 正常系ではリソース表現に一切の加工を行わずレスポンスします。異常系のみ`application/problem+json`形式を採用し、HTTPステータスコードと`Content-Type`ヘッダによって正常系と異常系を判別します。
- `{success, data, error}`形式の共通エンベロープは採用しません。HTTPステータスコードとボディ内の成否フラグに不整合が生じる恐れがあり、CDN, リトライ制御, 監視システム, OpenTelemetryがHTTPステータスコードを前提としているためです。さらに自動生成されるクライアント型が冗長になります。
- 例外として、部分成功が発生するバッチ処理(全体をHTTP 200で返却し、各アイテムに`{id, status, result | problem}`を格納する形式), GraphQLおよびJSON-RPC, 中間経路でHTTPステータスコードが書き換えられる環境ではエンベロープの使用を許容します。
- メタ情報は用途に応じた領域へ配置します。ページネーションはコレクションの`{items, next_cursor}`, 非推奨の告知は`Deprecation`ヘッダおよび`Sunset`ヘッダ, リクエストIDは`traceparent`ヘッダまたは`X-Request-Id`ヘッダを使用します。

## レスポンス形式

RFC 9457の仕様に対し、拡張メンバとして`code`, `params`, `errors[].pointer`を追加します。

```json
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{
  "type": "https://api.example.com/problems/validation.failed",
  "status": 422,
  "code": "validation.failed",
  "detail": "2 fields are invalid",
  "instance": "urn:request:01JF...",
  "errors": [
    { "code": "validation.too_long", "pointer": "/name", "params": { "max": 140 } },
    { "code": "validation.required", "pointer": "/email" }
  ]
}
```

- `type`は`code`から機械的に生成するURIとし、両者の二重管理を防止します。
- `detail`は開発者向けの英語文字列で固定し、クライアント画面への表示対象から除外します。
- `params`には数値や記号などの値のみを格納します。翻訳済み文字列(項目名など)は含めず、項目名はクライアント側で`pointer`から解決します。
- `title`は省略可能です。
- フィールド単位のエラーは配列とJSON Pointerの組で表現します。

## エラーカタログとコード生成

エラーカタログの記述例は`references/catalog.example.yaml`を参照してください。カタログを起点として以下の要素を生成します。

- サーバ側コード: `code`ごとの型付きコンストラクタを生成します。ハンドラではHTTPレスポンスを組み立てずドメインエラーの返却に専念し、`problem+json`への変換処理は単一のミドルウェアへ集約します。
- クライアント型定義: `code`を判別子(discriminator)とするユニオン型を生成し、`params`の型も`code`ごとに固定します。未知の`code`を受信した際にデコード処理が失敗しないよう、`unknown`バリアントを必須で含めます。
- i18nのCI検証: すべての`code`と全ロケールの組み合わせに対する文言の存在と、ICUプレースホルダおよびカタログ側`params`の整合性を検証します。
- Flutter向けキー変換: Flutterの`gen-l10n`ではARBキーが有効なDart識別子である必要があるため、`validation.too_long`を`errorValidationTooLong`へ変換する規則を生成器側で固定します。

エラーコードの運用規約は以下のとおりです。

- `domain.reason`形式の名前空間を付与します。
- エラーの意味が変更される場合は既存のコードを再利用せず、新規のコードを追加します。

## クライアントの表示処理

文言解決処理は`formatError(e)`の単一関数へ集約し、以下の優先順位でフォールバックを実行します。

1. `code`に直接対応する文言
2. ドメインの既定文言(`validation._default`など)
3. ステータスクラス(4xx/5xx)ごとの汎用文言

サーバ側へ新規`code`を追加してからクライアントの更新が完了するまでの期間は2または3の文言で表示を維持します。クライアント側の型定義を更新した時点で型の網羅性チェックが適用されます。

## 内部エラーの隠蔽(プロプライエタリな製品など)

内部エラーを隠蔽する際もレスポンス形式自体は変更しません。外部へ開示するコードの範囲を制御し、内部コードから公開コードへの対応関係をカタログに定義します。境界となる単一のミドルウェアで内部エラーを公開エラーへ射影します。

- ドメインレイヤは詳細な内部コードを維持した状態でエラーを返却します。ログ, メトリクス, アラートはこの内部コードを用いて集計します。
- カタログの`public_as`によって内部コードを公開コードへ置換します。開示範囲の判断をアプリケーションコードへ分散させず、カタログ上で一覧管理します。
- 外部への開示はopt-in方式とします。カタログに未定義のエラーおよび公開指定のないエラーはすべて`internal.unexpected`(HTTP 500)へ統合します。
- 開示先ごとに公開範囲を変更する場合は`public: {default: ..., partner: ...}`の形式で開示先別の定義を記述し、ミドルウェアが呼び出し元に応じて適用先を選択します。

各レイヤへ`try-catch`を分散させないための構成は以下のとおりです(言語別の具体例は各参照ドキュメントを参照してください)。

- 中間レイヤではエラーの分類を実施せず、原因をラップして上位レイヤへ伝搬する処理のみを実行します(Goの`%w`, Pythonの`raise ... from`, JavaScriptおよびPHPの`cause`・`previous`)。
- 境界となる1か所で原因チェーンからカタログ定義済みのエラーを検索し、公開エラーへ射影します。`try-catch`の記述はこの境界に限定します。
- フレームワーク固有のバリデーションエラー(Pydantic, Laravel Validator, Symfony Validator, Valibotなど)も境界でカタログのコードへ変換します。ライブラリのエラー名をAPIの契約として直接露出しません。
- 外部依存(決済代行サービス, 上流APIなど)のエラーは依存先ごとのアダプタ(腐敗防止レイヤ)で一度のみ自前のコードへ変換します。呼び出し箇所ごとの捕捉と書き換えを排除します。

情報漏洩が発生しやすい箇所の確認項目は以下のとおりです。

- アカウント列挙の防止: ユーザ不在とパスワード不一致に同一のコードを割り当て、レスポンス時間も均一化します。
- 権限のないリソースの隠蔽: HTTP 403ではなくHTTP 404を返却し、リソースの存在自体を判別不能とします。
- `detail`の制御: 本番環境では固定文言を設定するか省略します。本番環境と開発環境でレスポンス構造は変更せず、値のみを切り替えます。
- `params`のフィルタリング: カタログで公開を許可したキー以外はミドルウェアで除去します。これにより内部ID, 上流ベンダ名, SQL断片の混入を防止します。
- サポート対応: 外部へは`instance`(リクエストID)のみを返却し、内部コードおよび原因チェーンはそのIDを用いてログから検索できる構成とします。

## レビュー時の確認項目

- 表示用文言のフィールドと機械判定用の識別子を兼用していないか
- `params`に翻訳済み文字列や内部情報が混入していないか
- ハンドラやサービスレイヤでHTTPレスポンスを直接組み立てていないか
- 未知の`code`を受信した際にクライアントのデコード処理が失敗しないか
- カタログに未定義のエラーが既定で非公開となるか
- すべての`code`に対して全ロケールの文言が存在するかをCIで検証しているか
