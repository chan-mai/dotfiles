---
name: web-app-setup
description: Webアプリケーションを新規構築する際の構成と手順。指定がない場合はNuxt, tsrs, vize, @chan-mai/oxc-configの構成で作成する
---

# Webアプリケーションの立ち上げ

構成の指定がない場合、以下の構成でpnpm workspaceを構築します。APIサーバ等を後から`apps/`配下へ追加できるよう、Webアプリケーションは`apps/web`へ配置します。

| 用途 | パッケージ |
|---|---|
| フレームワーク | `nuxt`, `vue` |
| Vue SFCのコンパイル | `vize`, `@vizejs/nuxt` |
| 型検査 | `tsrs` |
| lint, format | `oxlint`, `oxfmt`, `@chan-mai/oxc-config` |
| 並列起動 | `concurrently` |
| スタイル | `tailwindcss`, `@tailwindcss/vite`, `kiso.css` |
| UI部品, アニメーション | `@headlessui/vue`, `gsap` |
| アイコン, フォント | `@nuxt/icon`および`@iconify-json/lucide`, `@nuxt/fonts`および`@fontsource/*` |

利用者が別のフレームワークや構成を指定した場合、その指定に従います。本skillの手順のうち該当する工程に限定して適用します。

## 実装方針

動作することのみを完了基準とせず、責務分割が明瞭で保守性の高い実装を優先します。

- サーバのcoreは`server/core/<name>/`に置き、各ディレクトリを次の5ファイルだけで構成する。これ以外のファイル名, サブディレクトリ, `modules/`, `domain/`, `services/`, `repositories/`の構成を許可しない
  - `<name>.service.ts`
  - `<name>.entity.ts`
  - `<name>.repository.ts`
  - `<name>.schema.ts`
  - `index.ts`
- `<name>.service.ts`は処理, `<name>.entity.ts`はドメインの型と判定, `<name>.repository.ts`はデータアクセス, `<name>.schema.ts`はテーブル定義と入出力スキーマ, `index.ts`は外部公開を担当する。DDDの集約, 値オブジェクト, ドメインサービス, ユースケースレイヤのように、抽象化自体を目的としたレイヤやクラスは追加しない
- 依存はDIで注入する。serviceはrepositoryを引数で受け取り、生成箇所で具体的な実装を組み立てる
- 認証, 認可, 課金のいずれかを実装する場合、事前に[`references/context-separation.md`](references/context-separation.md)を参照し、coreの処理から分離する

## 手順

### 1. 前提の確定

以下の項目のうち依頼に含まれていない事項を1回の確認でまとめて質問します。各項目には既定値を併記します。

- アプリケーション名と作成先ディレクトリ
- 描画方式: SPA(`ssr: false`, 既定)またはSSR
- デプロイ先: Node.jsサーバ(既定)またはCloudflare Workers
- 本文フォント
- ブランドカラー(未定の場合はcolorbase.appで候補を取得)
- APIサーバ等のWebアプリケーション以外に作成するパッケージ
- 認証, 認可, 課金の有無(既定はなし)

完了条件として、上記全項目の値が確定している必要があります。

### 2. バージョンの取得

`https://registry.npmjs.org/<package>`から各パッケージの`dist-tags.latest`を取得し、`pnpm-workspace.yaml`の`catalog`へ固定バージョンで記載します。`package.json`からは`catalog:`で参照します。Node.jsおよびpnpmのバージョンは`node --version`と`pnpm --version`で確認し、`engines`と`packageManager`へ記載します。CIで使用するGitHub Actionsには各レポジトリにおける最新リリースのメジャーバージョンタグを指定します。

完了条件として、全依存パッケージが`catalog`へ固定バージョンで記載され、テンプレート内の`<latest major>`がすべて置換されている必要があります。

### 3. ファイルの作成

[`references/nuxt.md`](references/nuxt.md)のテンプレートに従ってファイルを作成し、手順1で確定した値を反映します。処理を実装する場合は「実装方針」に従います。画面を実装する場合は`ui-design` skillの規則に従います。

### 4. 動作確認

以下のコマンドを順に実行し、すべてが終了コード0で完了することを確認します。

```sh
pnpm install
pnpm format
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
```

続けて`pnpm dev`で開発サーバを並列起動し、トップページがHTTP 200を返却すること, ブラウザで表示したページにコンソールエラーが発生していないことを確認します。

完了条件として、上記コマンドがすべて成功し、ブラウザ上でトップページが表示されている必要があります。

### 5. 報告

作成したファイルの一覧, 採用したパッケージバージョン, 手順4における各コマンドの実行結果を報告します。
