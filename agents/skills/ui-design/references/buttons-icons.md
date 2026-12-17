# ボタンとアイコン

本ドキュメントは`SKILL.md`の「ボタンとアイコン」節の規則について、理由, 数値・判断基準, 実装方法, 例外を定義します。

## アイコンのみのボタンにする操作

> 削除, 解除, アーカイブ, 実行, 設定, 履歴の操作はアイコンのみのボタンとする

### 理由

- ツールバー項目にはテキストより視認・識別が速いシンボルを使用する。編集のようにシンボル化が困難な操作は対象外とする
- アイコンのみのボタンは、標準化されておりラベルなしで識別可能な場合、および領域制約により複数操作をツールバーへ並列配置する場合に採用する
- 削除にはごみ箱, アーカイブには箱のアイコンが業界標準として広く定着している

### 数値・判断基準

- WCAG 2.5.8 Target Size (Minimum): ポインタ操作の対象領域は24×24 CSS px以上を確保する
- 24px未満の対象は、中心へ配置した直径24pxの円が他の操作対象や他の円と重ならない間隔がある場合に限り例外となる
- WCAG 2.5.5 Target Size (Enhanced)の基準は44×44 CSS pxである。タッチ操作の対象は44×44 CSS px以上を基準とする

### 実装方法

- 可視テキストを持たないボタンには`aria-label`によってaccessible nameを付与する。名称は外観ではなく機能を表す。操作を示す語順は「テキスト」節のラベル規則に従う。名称にrole名は含めず、多言語対応時は`aria-label`の値も翻訳対象とする
- アイコンのみのボタンには実行結果を明記したtooltipを付与する
- tooltipの付与対象はアイコンのみのボタンなど可視ラベルを持たない要素に限定する
- ARIAのTooltip Patternに従い、tooltipはキーボードフォーカスとポインタホバーの双方で表示し、Escapeキーで閉じる。tooltip要素へ`role="tooltip"`を設定し、ボタンから`aria-describedby`で参照する。tooltip自体はフォーカスを受け取らず、フォーカスはボタン上に維持する。表示は短い遅延後に開始し、ポインタがボタンまたはtooltip上にある間は表示を継続する。なお、このパターンは策定中であり確定仕様ではない
- `title`属性によるtooltipはタッチ専用端末およびキーボード操作の利用者に表示されないため使用しない
- tooltipは外部ライブラリを使用せず実装する。ボタンとtooltipを含む領域のホバー状態と、ボタンのフォーカス状態を個別に管理する。Escapeキーによる非表示後は、ホバーとフォーカスの両方が解除されるまで再表示しない
- Headless UIにはtooltipコンポーネントが存在しないため、クリック操作で開く補足表示が必要な場合はHeadless UIの`Popover`を使用する
- tooltipへ文字列を表示する場合、WCAG 2.5.3 Label in Nameのベストプラクティスに従い、accessible nameをその文字列で開始する
- アイコンは`nuxt-icon`の`<Icon name="lucide:trash-2" />`形式で記述する。`size`の既定値は`1em`, `mode`は`css`(既定)または`svg`である。コレクションは`@iconify-json/lucide`をインストールしてローカルから配信する
- Lucideのアイコン名は削除に`trash-2`, アーカイブに`archive`, 設定に`settings`, 履歴に`history`を使用する
- 削除などの不可逆操作ではアイコンボタンから確認モーダルを開き、モーダル内の確定ボタンへ操作文言を記載する。モーダルの規則は「モーダルと確認」節を参照する
- 最初のトリガ操作には通常ボタンを使用し、最終確定ボタンに警告様式のボタンを使用する

```vue
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useId, watch } from 'vue'

const hovered = shallowRef(false)
const focused = shallowRef(false)
const dismissed = shallowRef(false)
const open = shallowRef(false)
const active = computed(() => hovered.value || focused.value)
const tooltipId = useId()

watch(active, (value, _, onCleanup) => {
  if (!value) {
    open.value = false
    dismissed.value = false
    return
  }
  const timer = setTimeout(() => {
    if (!dismissed.value) open.value = true
  }, 300)
  onCleanup(() => clearTimeout(timer))
}, { flush: 'sync' })

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !active.value) return
  if (open.value) {
    event.preventDefault()
    event.stopPropagation()
  }
  dismissed.value = true
  open.value = false
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <span class="relative inline-flex" @mouseenter="hovered = true" @mouseleave="hovered = false">
    <button
      type="button"
      aria-label="削除"
      :aria-describedby="open ? tooltipId : undefined"
      class="..."
      @focus="focused = true"
      @blur="focused = false"
    >
      <Icon aria-hidden="true" name="lucide:trash-2"/>
    </button>
    <span v-if="open" :id="tooltipId" role="tooltip" class="absolute left-1/2 top-full -translate-x-1/2 whitespace-nowrap rounded-lg border-2 border-line bg-surface px-2 py-1 text-sm text-ink">削除</span>
  </span>
</template>
```

### 例外

- モバイル端末ではホバー操作が存在しないためtooltipを利用できない。タッチ操作中心の画面ではtooltipに依存せず意味を識別できるアイコンを選定する
- WCAG 2.5.8の例外は間隔(Spacing), 同一機能の代替対象(Equivalent), 文中リンク(Inline), ブラウザ標準の外観(User agent control), 配置自体が情報である場合(Essential)の5つである

## 塗りと背景色の変化によるボタン表現

> ボタンは塗りつぶしまたは背景色の変化で表現する。borderは付与しない

### 理由

- テキストやアイコンからボタンと識別できる場合、押下範囲を示す外枠(border等)はWCAG 1.4.11 Non-text Contrastの要件対象にならない
- 編集ツールバーに並ぶアイコン群はborderや背景色がなくてもボタンとして認識される
- ボタン内のテキストとアイコンがコントラスト要件を満たせば、ボタンの外周線(stroke)にコントラスト要件は課されない
- テキストのみで表示するボタンは最も目立たない補助操作に使用する

### 数値・判断基準

- ボタン内のテキストは4.5:1以上, アイコンは3:1以上のコントラスト比をすべての操作状態で背景に対して確保する
- 外枠が不要なボタンでも、フォーカス表示には隣接色に対して3:1以上のコントラスト比が必要である(WCAG 1.4.11)。例として白背景に対する灰色`#949494`のフォーカス表示が挙げられる
- ホバー状態は背景色をわずかに暗くする表現を標準とする
- ホバー表現自体に3:1は必須ではない。ただしホバー状態によってボタン本体, フォーカス表示, 選択表示のコントラスト比を低下させてはならない

### 実装方法

- 塗りつぶしボタンは`bg-*`および`hover:bg-*`トークンで定義し、背景色変化のみで示すボタンは`bg-transparent`および`hover:bg-*`トークンで定義する。色はトークンのみを参照する(「色」節を参照)
- フォーカス表示は「フォーカスと入力」節の規則に従う

### 例外

- 無効状態(`disabled`)のボタンはコントラスト要件の対象外である(WCAG 1.4.11)

## 意味に合うアイコンの選択

> アイコンは操作の意味に適合するものを選択する(再取得にはsync系)

### 理由

- 広く認識されるアイコンはホーム, 印刷, 検索の虫眼鏡などに限定される。それ以外の多くのアイコンは利用者にとって意味が曖昧になりやすい傾向がある
- 時計アイコンを閲覧履歴の意味で使用すると、利用者が意図を認識できず押下されない場合がある
- アイコンは操作や内容に直接関係する既知の視覚的メタファを用いる場合に最も高い理解度を得られる
- 同一機能の保存ボタンをあるページではフロッピーディスク, 別ページではチェックマークで表現すると、WCAG 3.2.4 Consistent Identificationに不適合となる

### 数値・判断基準

- 特定の意味に対応するアイコンを5秒以内に想起できない場合、アイコン単独で意味を伝達することは困難と判断する
- 利用者に対してアイコンが何を表すかを確認し、認識精度を検証する
- チェックマークは「承認」「完了」「含む」など文脈によって多義的に解釈されるため使用時は注意が必要である

### 実装方法

- 再取得にはLucideの`refresh-cw`や`rotate-cw`といった回転矢印アイコンを使用する
- 同一機能に対して異なるアイコンまたは異なるaccessible nameを割り当てるとWCAG 3.2.4に不適合となる。同一機能には全画面で同一アイコンかつ同一のaccessible nameを適用する

## アイコンの様式の統一

> アイコンの様式(線か塗りか, 線の太さ, 角の丸み)を全画面で統一する

### 理由

- アプリケーション内の全アイコンでサイズ, 細部の密度, 線幅, 視点を統一する。カスタムアイコンとシステムアイコンを混在させる場合も同様である
- Lucideは無関係なアイコンの集合ではなく、一貫した設計体系に基づくアイコンセットである

### 数値・判断基準

- Lucideの設計規則では24×24pxのキャンバスを使用し、外縁から1px以上の余白を確保する
- 線幅は2pxで統一する
- 線の接合部(line join)と端点(line cap)を丸め、線は中央揃えとする
- 90°の角は8px以上の図形で半径2px, 8px未満の図形で半径1pxの丸みを付け、3本以上の線が交差する角は丸めず直角を維持する
- 独立した要素間は2px以上の間隔を確保する
- アイコンの太さは隣接する文字の太さに合わせる
- テキストと並列配置する箇所(ツールバー, 一覧)にはoutline様式を使用する

### 実装方法

- Lucideのstroke widthの既定値は2pxであり、描画サイズを変更すると線幅も比例して変化する
- Lucideのフレームワーク向けパッケージでは`nonScalingStroke`propを有効化することでサイズにかかわらず線幅を2pxに固定できる
- `nuxt-icon`の`<Icon>`はこのpropを持たないため、同一画面内のアイコンは同一サイズで描画して線幅を統一する
- アイコンは原則としてLucideコレクションから選定する(「装飾」節の規則)
- `nuxt-icon`では`nuxt.config`の`icon.serverBundle.collections`でバンドル対象のコレクションを明示できる
- 非対称アイコン(ダウンロード等)が幾何学的な中央揃えで低く見える場合は、余白を調整して視覚的な中央へ揃える

## 表示切り替えにおけるテキストの併記

> 表示切り替えコントロールはアイコンのみで並列配置し、アクティブな項目に限定してテキストを併記する

### 理由

- アイコンのみの項目は意味が伝わりにくいため、tooltipを利用可能な環境では各項目へtooltipを付与する

### 数値・判断基準

- ARIAのRadio Groupでは同時選択可能な項目数を1つに限定する
- 単一選択の切り替えコントロールでは常に1項目のみを選択状態とする(「フォーム部品」節の規則)

### 実装方法

- 単一選択の切り替えはHeadless UIの`RadioGroup`で実装し、`RadioGroupOption`の`v-slot`にある`checked`を用いて選択状態のスタイルを切り替える
- Headless UIの`RadioGroup`はフォーカス中の矢印キー操作による選択変更をサポートしている
- Headless UIは状態を`data-headlessui-state`属性としても出力する
- Tailwind CSSでは`aria-checked:`バリアントで`aria-checked="true"`要素へ、`data-*`バリアントでdata属性を持つ要素へスタイルを適用できる
- 単独のオン・オフ切り替えには`aria-pressed`属性を持つトグルボタンを使用し、状態変化時にラベル文字列を変更しない
- アイコンのみの項目にも`aria-label`でaccessible nameを付与する。アクティブ項目へ表示する可視テキストはWCAG 2.5.3 Label in Nameのベストプラクティスに従い、accessible nameの先頭と一致させる
- ツールバー内へ配置する場合、ARIAのToolbar Patternに従いTabキーの停止位置をツールバー全体で1か所とし、項目間移動には矢印キーを使用する

## 入力欄に付属するボタンの高さ揃え

> 入力欄に付属するボタンは入力欄と高さを統一し、一体のUIとして構成する

### 理由

- 入力欄の左右へテキスト, ボタン, ボタングループを連結した構成(input group)は、単一の入力欄を拡張したコンポーネントとして扱う
- ボタンサイズは連結する入力欄の高さへ適合させる

### 数値・判断基準

- ボタンの高さには入力欄の高さトークン(例: 32px, 40px)と同一の値を指定する

### 実装方法

- 入力欄とボタンを単一のflexコンテナへ格納し、`border-radius`はグループ先頭と末尾要素の外側の角のみに適用する
- 入力欄とボタンを1行に維持するため、flexコンテナへ`flex-nowrap`を指定して折り返しを防止する
- `label`要素はグループの外側へ配置する

## 同じ役割のボタンの色の統一

> 同一の役割を持つボタンの色を統一する

### 理由

- ボタンの様式は`primary`, `secondary`, `tertiary`のように重要度で分類するのが一般的である。1つのボタンが持つ様式は1種類に限定し、ホバー等の操作状態とは分離して管理する
- WCAG 3.2.4は同一機能を持つコンポーネントを一連のページで一貫して識別できることを要求している
- アイコンのみのボタンに割り当てる色トークンは画面によって変更しない

### 数値・判断基準

- 主要ボタン(`primary`)は1画面あたり1つに限定する
- 選択肢の中で推奨する1つはサイズではなく様式(style)で区別する
- 同一優先度のボタンが3つ以上並ぶ場合はすべて中立の背景色に統一する

### 実装方法

- ボタンコンポーネントへ`variant`(例: `primary`, `secondary`, `ghost`, `danger`)を定義し、配色は各`variant`に対応するトークンのみから参照する

## 破壊的な操作のホバー時の配色

> サインアウトなどの破壊的な操作ではホバー時の文字色と背景色を赤系へ変化させる

### 理由

- 破壊的操作のボタンには赤色を使用する
- `danger`様式のボタンは削除や除去など利用者データを損なう恐れのある操作に適用する。取り消せない破壊的操作では最終確認画面で表示する
- 警告様式のボタンは容易に取り消せない重大な結果を伴う操作に限定し、使用を最小限に抑える

### 数値・判断基準

- ボタン内テキストはすべての操作状態で4.5:1以上のコントラスト比を満たす
- 赤文字と赤系背景の組み合わせでも4.5:1以上のコントラスト比を確保する
- WCAG 1.4.1 Use of Colorに従い、色を情報伝達の唯一の手段にしない。赤色のみに依存せず、文脈とボタン文言によって実行結果を明示する

### 実装方法

- 通常時は他ボタンと同一の様式で表示し、ホバー時に`danger`トークン(例: `hover:text-danger`, `hover:bg-danger-subtle`)へ切り替える
- 破壊的操作のボタンはEnterキーで確定される既定ボタンに設定しない。目立つボタンは内容を確認せずに誤押下される恐れがあるためである

## ボタンのラベルの折り返し防止

> ボタンラベルは折り返さない設定とする

### 理由

- 高さ可変ボタンは2行テキストが必須となる場面に限定し、それ以外では標準高さのボタンを使用する
- ナビゲーションラベルは1行で表示する

### 数値・判断基準

- ボタンラベルは操作を表す数語で構成する。語順は「テキスト」節のラベル規則に従う

### 実装方法

- CSSの`white-space: nowrap`(Tailwind CSSの`whitespace-nowrap`)を指定して折り返しを防止する
- 領域内に収まらない場合は、より簡潔な語へ変更して1行に収める
