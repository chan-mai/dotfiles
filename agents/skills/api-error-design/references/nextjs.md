# Next.js(App Router)

クライアント側の型定義および`formatError`の実装は`typescript-client.md`を参照してください。Next.jsではHTTPを介するRoute HandlersとHTTPを意識させないServer Actionsでエラーの返却方式が異なります。

## Route Handlers

Route Handlersにはアプリケーション全体を対象とするエラーハンドラが存在しないため、高階関数で境界を定義し、すべての`route.ts`をラップします。

```ts
// lib/api/with-problem.ts
import { unstable_rethrow } from 'next/navigation'
import type { NextRequest } from 'next/server'

type Handler<C> = (req: NextRequest, ctx: C) => Promise<Response>

// Route Handler共通境界, 例外をproblem+jsonへ射影
export function withProblem<C>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx)
    } catch (err) {
      unstable_rethrow(err) // redirectやnotFound等Next.js制御用エラーを再送出
      const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID()
      const p = toProblem(err, audienceOf(req))
      p.instance = `urn:request:${requestId}`

      console.error({ requestId, internalCode: internalCodeOf(err), publicCode: p.code, err })

      return Response.json(p, {
        status: p.status,
        headers: { 'content-type': 'application/problem+json' },
      })
    }
  }
}
```

```ts
// app/api/posts/route.ts
export const POST = withProblem(async (req) => {
  const input = parseOrThrow(PostInput, await req.json()) // 検証失敗時AppError(validation.failed)送出
  const post = await createPost(input)
  return Response.json(post, { status: 201 })
})
```

- `toProblem`は`cause`チェーンから`AppError`を検索し、カタログ定義に従って射影します。この実装はNuxtと共通化できます(`nuxt.md`の`toProblem`, `findCause`と同一の実装です)。
- `catch`ブロックの先頭で`unstable_rethrow`を呼び出してください。呼び出さない場合、`redirect()`や`notFound()`が内部で送出する制御用エラーまで`problem+json`へ変換されます。関数名はバージョンによって変更される可能性があるため、使用中のバージョンの公式ドキュメントで確認してください。
- ログ集約は`instrumentation.ts`の`onRequestError`へ統合することも可能ですが、同フックではレスポンス形式を変更できません。レスポンスへの射影処理は上記のラッパで実施します。

## Server Actions

Next.jsの公式ドキュメントでは、フォームのサーバ側バリデーションのような想定内のエラーを例外として送出せず、戻り値として表現し`useActionState`で処理する方式が推奨されています。HTTPステータスコードが存在しないため、`Problem`と同一構造のオブジェクトを戻り値へ含めます。

```ts
// lib/actions/result.ts
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; problem: Omit<Problem, 'type' | 'detail'> } // HTTP非経由, typeとdetail省略

// Action共通境界, 想定内は戻り値, 想定外は再送出
export function defineAction<I, T>(fn: (input: I) => Promise<T>) {
  return async (input: I): Promise<ActionResult<T>> => {
    try {
      return { ok: true, data: await fn(input) }
    } catch (err) {
      unstable_rethrow(err)
      const p = toProblem(err, 'default')
      if (p.code === 'internal.unexpected') throw err // error.tsxとonRequestErrorで処理
      return { ok: false, problem: p }
    }
  }
}
```

- 単発APIの`problem+json`, バッチ処理の各アイテム, Server Actionsの戻り値で`code`, `params`, `errors[]`の構造を統一すると、クライアント側の`formatError`およびフォームへのエラー割り当て処理を単一化できます。
- 想定外のエラーはServer Actionから再送出します。本番環境ではServer ComponentsおよびServer Actionsから送出されたエラーメッセージはクライアントへ送信されず、汎用メッセージとサーバログ照合用の`digest`へ置換されます。サポート対応では`digest`を`instance`と同一の用途で使用します。
- `useActionState`の初期値に`{ ok: true, data: null }`のような値を設定せず、`null`などの未送信状態を表す値を別途定義してください。

## Server ComponentsからAPIを呼び出す場合

自前の外部APIをServer Componentsから呼び出す場合、`parseProblem`の結果が`http.404`相当であれば`notFound()`, 認証系であれば`redirect()`を呼び出します。それ以外のエラーは送出して`error.tsx`へ処理を委譲します。エラーメッセージを画面へ直接レンダリングしません。

## 参考

- Next.js Error Handling: https://nextjs.org/docs/app/getting-started/error-handling
- Next.js Route Handlers: https://nextjs.org/docs/app/getting-started/route-handlers
