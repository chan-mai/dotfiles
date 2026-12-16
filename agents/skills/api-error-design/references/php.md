# PHP

## 共通: ドメインエラーの型

PHP標準の`Exception::$code`は`int`型であり文字列コードと意味が衝突するため、カタログのコードは専用プロパティに保持します。原因例外は`previous`で連結します。

```php
<?php

namespace App\Errors;

// カタログ定義ドメインエラー, errorCodeは内部コード
final class AppException extends \RuntimeException
{
    /**
     * @param array<string, scalar> $params
     * @param list<FieldError> $fields
     */
    public function __construct(
        public readonly string $errorCode,
        public readonly array $params = [],
        public readonly array $fields = [],
        ?\Throwable $previous = null,
    ) {
        parent::__construct($errorCode, 0, $previous);
    }

    // previousチェーン探索
    public static function find(\Throwable $e): ?self
    {
        for ($cur = $e; $cur !== null; $cur = $cur->getPrevious()) {
            if ($cur instanceof self) {
                return $cur;
            }
        }
        return null;
    }
}
```

## Laravel

Laravel 11以降では`bootstrap/app.php`の`withExceptions`で例外の報告とレンダリングを設定します。`render`のクロージャが`null`を返却するとLaravel標準のレンダリングが実行されるため、APIのパスに限定して自前の`problem+json`を返却できます。

```php
<?php
// bootstrap/app.php

use App\Errors\ProblemMapper;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    // ...
    ->withExceptions(function (Exceptions $exceptions): void {
        // API境界, 例外をproblem+jsonへ射影
        $exceptions->render(function (\Throwable $e, Request $request) {
            if (! $request->is('api/*')) {
                return null; // Web側は標準レンダリング実行
            }
            $problem = ProblemMapper::fromThrowable($e, $request);
            return response()->json($problem, $problem['status'], [
                'Content-Type' => 'application/problem+json',
            ]);
        });
    })
    ->create();
```

`ProblemMapper::fromThrowable`の分岐条件は以下のとおりです。

| 例外 | 射影先 |
|---|---|
| `AppException::find($e)`が`null`以外 | カタログに従って射影 |
| `Illuminate\Validation\ValidationException` | `validation.failed`と`errors[]` |
| `AuthenticationException` / `AuthorizationException` | `auth.unauthenticated` / `auth.forbidden`(存在を隠蔽する場合は`http.not_found`) |
| `ModelNotFoundException` / `NotFoundHttpException` | `http.not_found` |
| `ThrottleRequestsException` | `http.too_many_requests`(`Retry-After`ヘッダを維持) |
| それ以外 | 常に`internal.unexpected` |

### Validatorの失敗の変換

`$e->validator->failed()`はフィールドごとに失敗したルール名とパラメータを返却します(例: `['name' => ['Max' => ['140']]]`)。メッセージ文字列を返却する`$e->errors()`ではなく、こちらを使用します。

```php
// Laravelルール名からカタログコードとparamsキー対応
private const RULE_MAP = [
    'Required' => ['validation.required', []],
    'Max' => ['validation.too_long', ['max']],
    'Min' => ['validation.too_short', ['min']],
    'Email' => ['validation.email', []],
    'Unique' => ['validation.taken', []],
];

/** @return list<array{code: string, pointer: string, params: array<string, mixed>}> */
private static function fieldProblems(ValidationException $e): array
{
    $out = [];
    foreach ($e->validator->failed() as $field => $rules) {
        foreach ($rules as $rule => $args) {
            [$code, $keys] = self::RULE_MAP[$rule] ?? ['validation.invalid', []];
            $params = [];
            foreach ($keys as $i => $key) {
                $params[$key] = is_numeric($args[$i] ?? null) ? +$args[$i] : null;
            }
            $out[] = [
                'code' => $code,
                'pointer' => '/' . str_replace('.', '/', $field), // items.0.nameを/items/0/nameへ変換
                'params' => array_filter($params, fn ($v) => $v !== null),
            ];
        }
    }
    return $out;
}
```

- `Max`および`Min`は対象の型(文字列, 数値, 配列, ファイル)によって意味が異なります。型に応じて`validation.too_long`, `validation.max_value`, `validation.too_many_items`などのコードへ分離する必要があるため、`$e->validator->getRules()`で`string`, `numeric`, `array`のいずれが指定されているかを確認して振り分けます。
- `Unique`ルールの引数にはテーブル名やカラム名が含まれるため、カタログで許可していない引数は`params`へ転記しません。
- `__()`による翻訳機能は使用しません。表示文言はクライアント側の責務として管理します。
- 例外の報告側では`$exceptions->context()`または例外クラスの`context()`メソッドで内部コードとリクエストIDをログへ出力します。本番環境では`APP_DEBUG=false`に設定されていることを必ず確認してください(`true`の場合、標準レンダリングによってスタックトレースが外部へ出力されます)。

## Symfony

`kernel.exception`イベントのサブスクライバをAPIの境界として配置します。

```php
<?php

namespace App\EventSubscriber;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\KernelEvents;

// API境界, 例外をproblem+jsonへ射影
final class ProblemSubscriber implements EventSubscriberInterface
{
    public function __construct(private readonly ProblemMapper $mapper) {}

    public static function getSubscribedEvents(): array
    {
        return [KernelEvents::EXCEPTION => ['onException', 0]];
    }

    public function onException(ExceptionEvent $event): void
    {
        $request = $event->getRequest();
        if (! str_starts_with($request->getPathInfo(), '/api/')) {
            return;
        }
        $problem = $this->mapper->fromThrowable($event->getThrowable(), $request);
        $event->setResponse(new JsonResponse($problem, $problem['status'], [
            'Content-Type' => 'application/problem+json',
        ]));
    }
}
```

### Validatorの違反の変換

`#[MapRequestPayload]`などでバリデーションに失敗すると、HTTP 422の`HttpException`の`previous`に`ValidationFailedException`が格納されます。`getViolations()`が返却する各違反オブジェクトは以下の情報を保持します。

- `getCode()`: 制約ごとのエラーコード定数(例: `Length::TOO_LONG_ERROR`のUUID文字列)
- `getParameters()`: `['{{ limit }}' => '140']`のようなプレースホルダ配列
- `getPropertyPath()`: `items[0].name`形式のプロパティパス

UUID文字列を直接返却せず、制約クラスの定数からカタログコードへの対応表を定義して変換します。

```php
private const VIOLATION_MAP = [
    Length::TOO_LONG_ERROR => ['validation.too_long', ['{{ limit }}' => 'max']],
    Length::TOO_SHORT_ERROR => ['validation.too_short', ['{{ limit }}' => 'min']],
    NotBlank::IS_BLANK_ERROR => ['validation.required', []],
    Email::INVALID_FORMAT_ERROR => ['validation.email', []],
];
```

プロパティパスの`items[0].name`は`/items/0/name`形式へ変換します。入力値そのものを表す`{{ value }}`は`params`へ転記しません。

### 既存の仕組みとの関係

- Symfony標準の`ProblemNormalizer`もproblem形式を出力しますが、`title`と`detail`を中心とした設計になっています。`code`や`params`の拡張メンバは独自に追加する必要があります。
- API Platformを使用している場合、`rfc_7807_compliant_errors`, `ErrorResource`, `ProblemExceptionInterface`によってドメイン例外をproblem形式へ変換できます。拡張メンバとして`code`と`params`を定義し、カタログ外の例外が確実にマスクされることを確認してください。

## 参考

- Laravel Error Handling: https://laravel.com/docs/12.x/errors
- Laravel Validation: https://laravel.com/docs/12.x/validation
- Symfony Validation: https://symfony.com/doc/current/validation.html
- API Platform Errors Handling: https://api-platform.com/docs/core/errors/
