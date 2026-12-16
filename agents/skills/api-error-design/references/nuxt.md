# Nuxt 4(Nitro/h3)

クライアント側の型定義および`formatError`の実装は`typescript-client.md`を参照してください。

## 前提となる挙動

- `createError`や`throw createError({ status, statusText, data })`で送出したエラーはh3固有のJSON形式(`statusCode`, `statusMessage`, `data`など)で返却されます。カスタムデータは`data`配下へ格納されるため、`useFetch`では`error.value.data.data`を参照する構造になります。
- APIルートでは`message`がクライアントへ送信されません。Nuxtの公式ドキュメントは`message`へ動的なユーザ入力を含めないよう注意喚起しています。
- 本番環境では`cause`がエラーレスポンスおよびエラーページのペイロードの双方に含まれません。
- h3は`HTTPError`と`createError`以外の未処理エラーについて、JSONレスポンスの`data`, `body`, `stack`, `message`を隠蔽します(h3 v2の公式ドキュメントに明記されています)。

h3の標準形式ではRFC 9457の仕様に適合しないため、APIルートは境界のラッパを用いて自前の`problem+json`を返却します。

## APIルートのラッパ

共通のラッパを`server/utils/`へ配置し、すべてのAPIルートをこのラッパ経由で定義します。`try-catch`の記述はこのファイルに限定します。

```ts
// server/utils/api-handler.ts
import type { H3Event } from 'h3'
import { toProblem } from './problem'

// APIルート共通境界, 例外をproblem+jsonへ射影
export function defineApiHandler<T>(handler: (event: H3Event) => Promise<T> | T) {
  return defineEventHandler(async (event) => {
    try {
      return await handler(event)
    } catch (err) {
      const requestId = getRequestHeader(event, 'x-request-id') ?? crypto.randomUUID()
      const p = toProblem(err, audienceOf(event))
      p.instance = `urn:request:${requestId}`

      console.error({ requestId, internalCode: internalCodeOf(err), publicCode: p.code, err })

      setResponseStatus(event, p.status)
      setResponseHeader(event, 'content-type', 'application/problem+json')
      return p
    }
  })
}
```

```ts
// server/utils/problem.ts
import { AppError } from '#shared/errors'

// 境界実行, 公開エラーへ射影
export function toProblem(err: unknown, audience: Audience): Problem {
  const appErr = findCause(err, (e): e is AppError => e instanceof AppError)
  if (!appErr) return internalProblem() // カタログ外エラー時常にinternal.unexpected
  return projectByCatalog(appErr, audience) // public_as適用, 非公開params除去
}

// causeチェーン探索
function findCause<E>(err: unknown, pred: (e: unknown) => e is E): E | undefined {
  for (let cur: unknown = err; cur; cur = (cur as { cause?: unknown }).cause) {
    if (pred(cur)) return cur
  }
  return undefined
}
```

- ドメインレイヤは`new AppError('validation.too_long', { params, cause })`を送出します。中間レイヤでは`new Error('...', { cause: err })`によるラップのみを実施します。
- `AppError`およびカタログ由来の型定義はNuxt 4の`shared/`ディレクトリ(`#shared`エイリアス)へ配置します。これにより`server/`と`app/`の双方から同一の定義を参照できます。
- APIルート内で`createError`を使用しないでください。h3固有の形式とRFC 9457形式が混在する原因となります。
- バリデーションライブラリ(Valibotなど)の検証エラーはラッパ内またはバリデーション用ユーティリティで`errors[]`(`code`, `pointer`, `params`)へ変換します。Valibotの`issue.type`や`issue.path`を直接返却しません。

アプリケーション全体へ適用する代替手段として、Nitroの`errorHandler`(`nuxt.config`の`nitro.errorHandler`へパスを指定)で全エラーを捕捉する構成も可能です。ただしページのSSRエラーにも適用されるため、パスや`Accept`ヘッダでAPIとページを分岐させる必要があります。影響範囲を`server/api`へ限定したい場合はラッパ方式を採用します。

## クライアントでの受信処理

自前の`problem+json`を返却する場合、`$fetch`(ofetch)の`FetchError`では`error.data`がレスポンスボディ本体を保持します。`useFetch`の`error.value.data`も同様です。

APIクライアントは`$fetch.create`で生成したインスタンスをプラグイン経由で提供します。`onResponseError`で`parseProblem`を実行し、`AppProblem`へ正規化します。

```ts
// app/plugins/api.ts
export default defineNuxtPlugin(() => {
  const api = $fetch.create({
    baseURL: '/api',
    onResponseError({ response }) {
      // AppProblemへ正規化, 再送出
      throw parseProblem(response.status, response.headers.get('content-type'), response._data)
    },
  })
  return { provide: { api } }
})
```

`useFetch`や`useAsyncData`で利用する場合は`$fetch`の代替として`$api`を指定します(`useFetch(url, { $fetch: useNuxtApp().$api })`)。

## 参考

- Nuxt createError: https://nuxt.com/docs/4.x/api/utils/create-error
- Nuxt Error Handling: https://nuxt.com/docs/4.x/getting-started/error-handling
- h3 Error Handling: https://h3.dev/guide/basics/error
