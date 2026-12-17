# Nuxt構成のテンプレート

`<app>`をアプリケーション名, `<YYYY-MM-DD>`を作成日, `<font>`を本文フォント名, `<font-package>`を`@fontsource/`配下のパッケージ名へ置換します。

## ディレクトリ構成

```
.
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── tsconfig.json
├── oxlint.config.ts
├── oxfmt.config.ts
├── .gitignore
├── .github/workflows/ci.yaml
└── apps/web
    ├── package.json
    ├── nuxt.config.ts
    ├── tsconfig.json
    └── app
        ├── app.vue
        ├── assets/css/main.css
        ├── layouts/default.vue
        └── pages/index.vue
```

## ルート

`package.json`:

```json
{
	"name": "<app>",
	"private": true,
	"type": "module",
	"scripts": {
		"dev": "concurrently --kill-others-on-fail \"pnpm:dev:*\"",
		"dev:web": "pnpm --filter @<app>/web dev",
		"build": "pnpm -r run build",
		"typecheck": "pnpm -r run typecheck",
		"lint": "TSRS_LINT_RUN_EXTERNAL_CODE=1 oxlint --type-aware",
		"format": "oxfmt",
		"format:check": "oxfmt --check"
	},
	"devDependencies": {
		"@chan-mai/oxc-config": "catalog:",
		"@types/node": "catalog:",
		"concurrently": "catalog:",
		"oxfmt": "catalog:",
		"oxlint": "catalog:",
		"oxlint-plugin-vize": "catalog:",
		"tsrs": "catalog:"
	},
	"engines": {
		"node": ">=<node major>"
	},
	"packageManager": "pnpm@<pnpm version>"
}
```

- `dev`は`concurrently`の短縮記法とワイルドカード(`pnpm:dev:*`)を用いて`dev:*`スクリプトを並列起動する。ログの先頭には`dev:`以降の名称(`web`等)がprefixとして出力される。APIサーバ等の別パッケージを追加する場合、ルートの`package.json`へ`dev:<パッケージ名>`スクリプトを追記すると並列起動の対象へ含められる
- `--kill-others-on-fail`を指定し、いずれかのプロセスが異常終了した際に残りのプロセスも終了させる
- `oxlint --type-aware`は`tsrs`がインストールされている場合に`oxlint-tsgolint`の代替として`tsrs-lint`を使用する。そのため`oxlint-tsgolint`は追加しない
- `TSRS_LINT_RUN_EXTERNAL_CODE=1`はNuxtが生成するtsconfig内の`vueCompilerOptions.plugins`を`tsrs-lint`へ実行させる目的で指定する

`pnpm-workspace.yaml`:

```yaml
packages:
  - apps/*
  - packages/*

allowBuilds:
  esbuild: true

catalog:
  '@chan-mai/oxc-config': <version>
  # 全依存パッケージを固定バージョンで記載
```

`pnpm install`でビルドスクリプトの実行許可を求められたパッケージは内容を確認したうえで`allowBuilds`へ追加します。

`tsconfig.base.json`:

```json
{
	"compilerOptions": {
		"target": "es2024",
		"lib": ["esnext"],
		"module": "nodenext",
		"moduleResolution": "nodenext",
		"types": ["node"],
		"strict": true,
		"noUncheckedIndexedAccess": true,
		"noImplicitOverride": true,
		"noUnusedLocals": true,
		"noUnusedParameters": true,
		"noFallthroughCasesInSwitch": true,
		"erasableSyntaxOnly": true,
		"verbatimModuleSyntax": true,
		"allowImportingTsExtensions": true,
		"rewriteRelativeImportExtensions": true,
		"isolatedModules": true,
		"skipLibCheck": true,
		"forceConsistentCasingInFileNames": true
	}
}
```

`tsconfig.json`:

```json
{
	"extends": "./tsconfig.base.json",
	"compilerOptions": {
		"noEmit": true
	},
	"include": ["oxlint.config.ts", "oxfmt.config.ts"]
}
```

`oxlint.config.ts`:

```ts
import { defineOxlintConfig } from '@chan-mai/oxc-config';
import { createVizeLintConfig } from 'oxlint-plugin-vize';

export default defineOxlintConfig({
	features: {
		nuxt: true,
	},
	overrides: {
		ignorePatterns: ['**/.nuxt/**', '**/.output/**', '**/dist/**'],
		extends: [createVizeLintConfig({ preset: 'essential' })],
		overrides: [
			{
				// ルート・レイアウト規約名対象外
				files: ['**/app/pages/**/*.vue', '**/app/layouts/**/*.vue', '**/app/app.vue', '**/app/error.vue'],
				rules: { 'vize/vue/multi-word-component-names': 'off' },
			},
		],
	},
});
```

- oxlint単体では`.vue`ファイルの`<script>`ブロックのみが検査対象となる。templateは`oxlint-plugin-vize`のruleで検査する
- `createVizeLintConfig`の`preset`には`oxlint`設定へruleが展開される値を指定する。展開されないpresetを指定するとtemplateが検査されないため、`createVizeLintConfig({ preset })`の戻り値における`rules`が空でないことを確認する
- Nuxtのページ, レイアウト, `app.vue`, `error.vue`ではファイル名がルート名やレイアウト名として機能する。そのためこれらのファイルでは`vize/vue/multi-word-component-names`を無効化する
- `vize`が報告する行番号はファイル先頭基準の位置となる。template内の位置はメッセージ末尾の`(at <template>:行:列)`へ出力される

`oxfmt.config.ts`:

```ts
import { defineOxfmtConfig } from '@chan-mai/oxc-config';

export default defineOxfmtConfig({
	features: {
		tailwindcss: { stylesheet: './apps/web/app/assets/css/main.css' },
	},
	overrides: {
		ignorePatterns: ['**/.nuxt/**', '**/.output/**', '**/dist/**', 'pnpm-lock.yaml'],
	},
});
```

`.gitignore`:

```
node_modules
dist
.nuxt
.output
.data
.env
```

`.github/workflows/ci.yaml`:

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}

jobs:
  ci:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@<latest major>
      - uses: pnpm/action-setup@<latest major>
        with:
          run_install: false
          cache: true
      - uses: actions/setup-node@<latest major>
        with:
          node-version: '<node major>'
      - run: pnpm install --frozen-lockfile
      - run: pnpm format:check
      - run: pnpm typecheck
      - run: pnpm lint
      - run: pnpm build
```

## apps/web

`package.json`:

```json
{
	"name": "@<app>/web",
	"private": true,
	"type": "module",
	"scripts": {
		"dev": "nuxt dev",
		"build": "nuxt build",
		"preview": "nuxt preview",
		"postinstall": "nuxt prepare",
		"typecheck": "nuxt prepare && tsrs --runExternalCode --noEmit -p .nuxt/tsconfig.app.json && tsrs --runExternalCode --noEmit -p .nuxt/tsconfig.server.json && tsrs --noEmit -p .nuxt/tsconfig.shared.json && tsrs --noEmit -p .nuxt/tsconfig.node.json"
	},
	"dependencies": {
		"@headlessui/vue": "catalog:",
		"@nuxt/fonts": "catalog:",
		"@nuxt/icon": "catalog:",
		"gsap": "catalog:",
		"nuxt": "catalog:",
		"vue": "catalog:"
	},
	"devDependencies": {
		"<font-package>": "catalog:",
		"@iconify-json/lucide": "catalog:",
		"@tailwindcss/vite": "catalog:",
		"@vizejs/nuxt": "catalog:",
		"kiso.css": "catalog:",
		"tailwindcss": "catalog:",
		"vize": "catalog:"
	}
}
```

- `typecheck`はNuxtが`.nuxt/`配下へ生成する`tsconfig.*.json`を1件ずつ検査する。`nuxt prepare`実行後に生成ファイルを確認し、`typecheck`および`apps/web/tsconfig.json`の`references`を実ファイル構成へ合わせる。`.vue`ファイルを含むtsconfigには`--runExternalCode`を付与する
- `nuxt prepare`は`.nuxt/tsconfig.*.json`を生成する。tsconfig未生成の状態で型検査が実行されるのを防ぐため、`postinstall`と`typecheck`の双方で実行する
- `vize`, `@vizejs/nuxt`, `oxlint-plugin-vize`のバージョンは同一に統一する

`nuxt.config.ts`:

```ts
import tailwindcss from '@tailwindcss/vite';

export default defineNuxtConfig({
	compatibilityDate: '<YYYY-MM-DD>',
	ssr: false,
	modules: ['@vizejs/nuxt', '@nuxt/icon', '@nuxt/fonts'],
	vize: {
		lint: false,
	},
	icon: {
		serverBundle: { collections: ['lucide'] },
		clientBundle: { scan: true },
		provider: 'server',
		fallbackToApi: false,
	},
	fonts: {
		npm: { remote: false },
		families: [{ name: '<font>', provider: 'npm', weights: [400, 500, 700] }],
	},
	css: ['~/assets/css/main.css'],
	vite: {
		plugins: [tailwindcss()],
	},
	app: {
		head: {
			htmlAttrs: { lang: 'ja' },
			title: '<app>',
		},
	},
	typescript: {
		strict: true,
	},
});
```

- `vize.lint: false`を指定すると、`@vizejs/nuxt`は`nuxt prepare`実行時にoxlint用設定ファイル(`.oxlint.vize.json`)を生成しない。templateの検査はルートの`oxlint.config.ts`で設定する
- `icon`および`fonts`の設定はビルド時と実行時に外部APIからアイコンやフォントを取得させないための構成である。アイコンはサーバへ同梱し、フォントは`@fontsource/*`パッケージから読み込む
- SSR構成とする場合は`ssr: false`を削除する

`tsconfig.json`:

```json
{
	"files": [],
	"references": [
		{ "path": "./.nuxt/tsconfig.app.json" },
		{ "path": "./.nuxt/tsconfig.server.json" },
		{ "path": "./.nuxt/tsconfig.shared.json" },
		{ "path": "./.nuxt/tsconfig.node.json" }
	]
}
```

`app/assets/css/main.css`:

```css
@layer theme, base, components, utilities;

@import 'tailwindcss/theme.css' layer(theme);
@import 'kiso.css' layer(base);
@import 'tailwindcss/utilities.css' layer(utilities);

:root {
	color-scheme: light;
	--canvas: #ffffff;
	--surface: #ffffff;
	--surface-muted: <値>;
	--line: <値>;
	--line-strong: <値>;
	--ink: <値>;
	--ink-muted: <値>;
	--ink-subtle: <値>;
	--brand: <ブランドカラー>;
	--brand-hover: <値>;
	--brand-soft: <値>;
	--primary: <値>;
	--primary-hover: <値>;
	--on-primary: <値>;
	--success: <値>;
	--warning: <値>;
	--danger: <値>;
}

@theme inline {
	--font-sans: '<font>', system-ui, sans-serif;
	--color-canvas: var(--canvas);
	--color-surface: var(--surface);
	/* :root全トークンを--color-*登録 */
}

@layer base {
	html {
		background-color: var(--color-canvas);
		color: var(--color-ink);
		font-family: var(--font-sans);
	}
}
```

- 色の値は手順1で確定したブランドカラーを基準とし、colorbase.appのパレットから取得する
- コンポーネントでは`bg-surface`, `text-ink`のようにトークン由来のクラスのみを使用し、色値を直接記述しない
- 共通スタイル(`.button`, `.field-input`等)は`@layer components`内で`@apply`を用いて定義する

`app/app.vue`:

```vue
<template>
	<NuxtLayout>
		<NuxtPage/>
	</NuxtLayout>
</template>
```
