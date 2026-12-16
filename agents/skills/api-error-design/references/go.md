# Go

## 方針

- ドメインレイヤはカタログ定義の`*apperr.Error`を返却します。中間レイヤでは`fmt.Errorf("...: %w", err)`による文脈の付与のみを実施します。
- ハンドラではレスポンスを組み立てず、エラーを`WriteError`へ引き渡す処理に限定します。
- 境界で`errors.As`を用いてエラーチェーンから`*apperr.Error`を検索します。該当するエラーが存在しない場合は常に`internal.unexpected`を返却します。
- 内部コードおよび原因チェーンはログへの出力に限定し、外部へは`instance`(リクエストID)のみを返却します。

## ドメインエラーの型

```go
package apperr

// カタログ定義ドメインエラー, Codeは内部コード
type Error struct {
	Code   string
	Params map[string]any
	Fields []FieldError
	cause  error
}

// フィールド単位エラー, PointerはJSON Pointer
type FieldError struct {
	Code    string
	Pointer string
	Params  map[string]any
}

func (e *Error) Error() string { return e.Code }
func (e *Error) Unwrap() error { return e.cause }

// チェーン内ドメインエラーの内部コード取得, 未検出時空文字
func CodeOf(err error) string {
	var ae *Error
	if errors.As(err, &ae) {
		return ae.Code
	}
	return ""
}
```

`apperr.TooLong(pointer string, max int)`などのコンストラクタはカタログから自動生成します。

## 境界での射影

```go
package httpapi

// RFC 9457形式, code/params/errors拡張
type Problem struct {
	Type     string         `json:"type"`
	Status   int            `json:"status"`
	Code     string         `json:"code"`
	Detail   string         `json:"detail,omitempty"`
	Instance string         `json:"instance,omitempty"`
	Params   map[string]any `json:"params,omitempty"`
	Errors   []FieldProblem `json:"errors,omitempty"`
}

// フィールド単位エラーレスポンス
type FieldProblem struct {
	Code    string         `json:"code"`
	Pointer string         `json:"pointer"`
	Params  map[string]any `json:"params,omitempty"`
}

// 境界実行, 公開エラーへ射影
func toProblem(err error, audience catalog.Audience) Problem {
	var ae *apperr.Error
	if !errors.As(err, &ae) {
		return catalog.Internal() // カタログ外エラー時常にinternal.unexpected
	}
	return catalog.Project(ae, audience) // public_as適用, 非公開params除去
}

// ハンドラ共通エラー出力, 内部コードと原因はログ限定
func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	reqID := r.Header.Get("X-Request-Id")
	p := toProblem(err, catalog.AudienceFromContext(r.Context()))
	p.Instance = "urn:request:" + reqID

	slog.ErrorContext(r.Context(), "request failed",
		"request_id", reqID,
		"internal_code", apperr.CodeOf(err),
		"public_code", p.Code,
		"err", err,
	)

	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(p.Status)
	_ = json.NewEncoder(w).Encode(p)
}
```

## ハンドラの形

エラーを返却するハンドラ型を定義し、アダプタ経由で`WriteError`を呼び出す構成とします。これにより各ハンドラで`WriteError`の呼び出しが漏れる余地を排除します。

```go
// エラー返却ハンドラ型
type HandlerFunc func(w http.ResponseWriter, r *http.Request) error

func (h HandlerFunc) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	defer func() {
		if v := recover(); v != nil {
			WriteError(w, r, fmt.Errorf("panic: %v", v))
		}
	}()
	if err := h(w, r); err != nil {
		WriteError(w, r, err)
	}
}
```

## 注意点

- `errors.As`はエラーチェーンの外側から走査し、最初に一致したエラーを返却します。アダプタで上流エラーを`apperr.Error`へ変換した場合、上流側に別の`apperr.Error`が含まれていても外側のエラーが優先されます。
- `errors.Join`で複数のドメインエラーを結合すると、`errors.As`は最初の1件のみを取得します。複数のフィールドエラーを集約する場合は`apperr.Error.Fields`へ格納します。
- リクエストボディのデコード失敗(`json.SyntaxError`, `json.UnmarshalTypeError`)はアダプタで`validation.malformed_body`などのカタログコードへ変換します。`err.Error()`の文字列を無加工で返却してはいけません。
