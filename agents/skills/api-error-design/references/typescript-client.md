# TypeScriptクライアント共通

Nuxt, Next.js, SPA, React Native等のTypeScriptクライアントでAPIエラーを受信する側に共通する実装です。Webフレームワーク固有の処理は`nuxt.md`または`nextjs.md`を参照してください。

## 生成する型

エラーカタログから`code`ごとの`params`型を持つユニオン型と既知コードの集合を生成します。

```ts
// カタログ由来の生成型
export type KnownProblem =
  | { code: 'validation.failed'; params?: undefined }
  | { code: 'validation.too_long'; params: { max: number } }
  | { code: 'validation.required'; params?: undefined }
  | { code: 'billing.card_declined'; params: { decline_code: string } }
  | { code: 'auth.invalid_credentials'; params?: undefined }

export type KnownCode = KnownProblem['code']
export const KNOWN_CODES: ReadonlySet<string> = new Set<KnownCode>([
  'validation.failed',
  'validation.too_long',
  'validation.required',
  'billing.card_declined',
  'auth.invalid_credentials',
])
```

## 未知コードの扱い

`code: string`をユニオン型に混在させると型の絞り込みが機能しなくなるため、既知コードかどうかを1段外側のプロパティ(`known`)で判別します。サーバ側が先行リリースされ未知のコードが返却された場合でも、デコード処理が失敗しない構造とします。

```ts
export type FieldProblem = { code: string; pointer: string; params?: Record<string, unknown> }

export type AppProblem =
  | { known: true; status: number; problem: KnownProblem; errors: FieldProblem[]; instance?: string }
  | { known: false; status: number; code: string; errors: FieldProblem[]; instance?: string }

// レスポンス変換, 非problem時http.<status>
export function parseProblem(status: number, contentType: string | null, body: unknown): AppProblem {
  const isProblem = contentType?.includes('application/problem+json') && typeof body === 'object' && body !== null
  const b = (isProblem ? body : {}) as Record<string, unknown>
  const code = typeof b.code === 'string' ? b.code : `http.${status}`
  const errors = Array.isArray(b.errors) ? (b.errors as FieldProblem[]) : []
  const instance = typeof b.instance === 'string' ? b.instance : undefined

  if (KNOWN_CODES.has(code)) {
    return { known: true, status, problem: { code, params: b.params } as KnownProblem, errors, instance }
  }
  return { known: false, status, code, errors, instance }
}
```

`params`の実行時検証が必要な場合、カタログからValibotのスキーマも生成し、`KNOWN_CODES.has(code)`による判定後に該当コードのスキーマで検証します。`v.variant`をレスポンス全体へ適用すると未知コードの受信時に検証が失敗するため使用しません。

## 文言の解決

i18nライブラリ(vue-i18n, next-intl, i18nextなど)の呼び出し方を共通化する最小のインターフェースを定義し、文言解決処理を`formatError`の単一関数へ集約します。

```ts
export interface Translator {
  has(key: string): boolean // te, t.has, exists相当
  t(key: string, params?: Record<string, unknown>): string
}

// code, ドメイン既定, ステータスクラス順で補完
export function formatError(tr: Translator, code: string, status: number, params?: Record<string, unknown>): string {
  const domain = code.split('.')[0]
  const candidates = [`errors.${code}`, `errors.${domain}._default`, status >= 500 ? 'errors._5xx' : 'errors._4xx']
  const key = candidates.find((k) => tr.has(k)) ?? 'errors._unknown'
  return tr.t(key, params)
}

// pointerからフィールド項目名解決
export function fieldLabel(tr: Translator, form: string, pointer: string): string {
  const key = `fields.${form}${pointer.replaceAll('/', '.')}`
  return tr.has(key) ? tr.t(key) : pointer
}
```

- i18nのキーは`errors.<code>`に固定します。カタログの全コードと全ロケールの文言が存在するかと、ICUプレースホルダが一致するかをCIで検証します。
- 配列要素の`pointer`(`/items/0/name`など)のラベル解決では数値セグメントを`*`へ正規化する規則を定めます。

## 挙動の分岐

文言表示とは別に、`code`やHTTPステータスコードで挙動を分岐させる箇所(再認証, リトライ, フォームへのエラー割り当て)は`problem.code`の網羅的な`switch`文で記述し、`never`型のチェックを入れます。新規コードを型へ追加した時点で分岐漏れがコンパイルエラーとして検出されます。

## サポート対応

`instance`(リクエストID)はエラー表示に小さく添えるか、問い合わせフォームへ自動で添付します。ユーザへ内部コードは表示しません。
