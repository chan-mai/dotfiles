# Python

## FastAPI

FastAPIでは`app.exception_handler`で例外の型ごとにハンドラを登録できるため、ここをAPIの境界とします。最低限、以下の4種類を登録します。

| 例外 | 射影先 |
|---|---|
| `AppError`(自前のドメインエラー) | カタログに従って射影 |
| `RequestValidationError` | `validation.failed`と`errors[]` |
| `starlette.exceptions.HTTPException` | ルーティング由来の404や405などを`http.not_found`などへ変換 |
| `Exception` | 常に`internal.unexpected` |

```python
# app/errors/handlers.py
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

PROBLEM = "application/problem+json"


def problem_response(request: Request, problem: dict, internal_code: str | None, exc: BaseException) -> JSONResponse:
    request_id = request.headers.get("x-request-id") or new_request_id()
    problem["instance"] = f"urn:request:{request_id}"
    logger.error(
        "request failed",
        extra={"request_id": request_id, "internal_code": internal_code, "public_code": problem["code"]},
        exc_info=exc,
    )
    return JSONResponse(problem, status_code=problem["status"], media_type=PROBLEM)


def install(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError):
        return problem_response(request, catalog.project(exc, audience_of(request)), exc.code, exc)

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError):
        errors = [to_field_problem(e) for e in exc.errors()]
        return problem_response(request, catalog.validation_failed(errors), "validation.failed", exc)

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException):
        return problem_response(request, catalog.from_status(exc.status_code), None, exc)

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, exc: Exception):
        return problem_response(request, catalog.internal(), None, exc)
```

- 中間レイヤでは`raise AppError(...) from e`や`raise SomeError(...) from e`による原因の連結のみを実施します。`AppError`がチェーンの内側にラップされる場合に備え、`_unexpected`内でも`__cause__`を参照して`AppError`を検索すると、外側でラップされた場合も射影できます。
- FastAPIの`HTTPException`をビジネスロジックから直接送出しないでください。`detail`に文字列を設定する実装が広がりやすく、サーバ側で表示文言を管理する構造へ回帰するためです。

### Pydanticのバリデーションエラーの変換

Pydantic v2のエラーは`type`(`missing`, `string_too_long`など), `loc`, `ctx`(`max_length`など), `input`を保持するため、カタログの`code`, `pointer`, `params`へ変換しやすい構造になっています。Pydanticの`type`名をAPIの契約として直接露出せず、対応表を介して変換します。

```python
# Pydanticのtypeとctxの対応表
PYDANTIC_MAP: dict[str, tuple[str, dict[str, str]]] = {
    "missing": ("validation.required", {}),
    "string_too_long": ("validation.too_long", {"max_length": "max"}),
    "string_too_short": ("validation.too_short", {"min_length": "min"}),
    "less_than_equal": ("validation.max_value", {"le": "max"}),
    "greater_than_equal": ("validation.min_value", {"ge": "min"}),
}


def to_field_problem(e: dict) -> dict:
    code, ctx_map = PYDANTIC_MAP.get(e["type"], ("validation.invalid", {}))
    ctx = e.get("ctx") or {}
    params = {dst: ctx[src] for src, dst in ctx_map.items() if src in ctx}  # 許可キーのみ抽出
    loc = list(e["loc"])
    source = loc.pop(0) if loc and loc[0] in ("body", "query", "path", "header", "cookie") else "body"
    if source == "body":
        return {"code": code, "pointer": "/" + "/".join(str(p) for p in loc), "params": params}
    return {"code": code, "parameter": ".".join(str(p) for p in loc), "in": source, "params": params}
```

- `input`にはユーザが送信した値そのものが格納され、パスワードやトークンが含まれる恐れがあるためレスポンスには含めません。
- `ctx`には`value_error`の元例外オブジェクトのようにJSONへシリアライズできない値が格納される場合があるため、対応表で許可したキーのみを`params`へ転記します。
- リクエストボディ以外(クエリ, パス, ヘッダ)のエラーはJSON Pointerで表現できないため、`parameter`と`in`を使用します。この拡張もカタログとクライアント型定義に含めます。

### 既存ライブラリ

`fastapi-problem`や`fastapi-problem-details`はRFC 9457形式での出力機能を提供しています。ただし`title`や`detail`を表示文言として使用する前提の設計が多いため、採用する際は`code`, `params`, `errors[]`の拡張および未処理例外のマスクが設計方針どおりに動作するかを確認してください。

## Django REST framework

DRFでは`REST_FRAMEWORK["EXCEPTION_HANDLER"]`でビュー内の例外ハンドラを差し替えられます。このハンドラをAPIの境界とします。

```python
# settings.py
REST_FRAMEWORK = {"EXCEPTION_HANDLER": "app.errors.drf.exception_handler"}
```

```python
# app/errors/drf.py
from rest_framework.exceptions import ValidationError, APIException
from rest_framework.response import Response


def exception_handler(exc, context):
    request = context["request"]
    if isinstance(exc, AppError):
        problem = catalog.project(exc, audience_of(request))
    elif isinstance(exc, ValidationError):
        problem = catalog.validation_failed(drf_field_problems(exc.get_full_details()))
    elif isinstance(exc, APIException):
        problem = catalog.from_status(exc.status_code)  # 認証, 権限, スロットリング等
    else:
        problem = catalog.internal()
    log_failure(request, exc, problem)
    return Response(problem, status=problem["status"], content_type="application/problem+json")
```

- `get_full_details()`は各フィールドの`message`と`code`(`max_length`, `required`など)を返却します。`code`は利用できますが、`max_length`の値などのパラメータはDRFがメッセージへ埋め込んだ時点で失われます。`params`が必要なコードは`context["view"].get_serializer().fields`から制約値を補完するか、該当する検証で`AppError`を送出します。
- 例外ハンドラが`None`を返却するとDjango標準の500エラーとなるため、未知の例外も必ずここで`internal.unexpected`として返却します。
- このハンドラはDRFのビュー内で発生した例外に限定して適用されます。ミドルウェアやURL解決の段階で発生するエラーも形式を統一するため、`handler404`と`handler500`に同一形式を返却するビューを設定します。
- `drf-standardized-errors`は`type`と`errors[]`(`code`, `detail`, `attr`)の形式へ統一するライブラリで、本設計と近い構造を持ちます。採用する場合は`detail`をクライアント画面へ表示しない運用と`params`の補完方法を別途決定します。

## 参考

- FastAPI Handling Errors: https://fastapi.tiangolo.com/tutorial/handling-errors/
- Pydantic Validation Errors: https://docs.pydantic.dev/latest/errors/validation_errors/
- DRF Exceptions: https://www.django-rest-framework.org/api-guide/exceptions/
- drf-standardized-errors: https://github.com/ghazi-git/drf-standardized-errors
