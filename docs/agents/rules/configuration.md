# 設定の配置

## 配置先

| パス | 内容 |
| --- | --- |
| `modules/common.nix` | darwinとNixOSの両flakeが読み込む全ホスト共通のパッケージとフォント |
| `modules/darwin.nix` | macOSの全ホスト共通パッケージ |
| `modules/home.nix` | 両OS共通のhome-manager設定 |
| `modules/skills.nix` | `~/.agents/skills`へ配置するエージェントskillの一覧 |
| `system/darwin/_common/` | macOS共通設定(`darwin.nix`はnix-darwin, `home.nix`はhome-manager) |
| `system/nixos/_common/` | NixOS共通設定(`nixos.nix`, `desktop.nix`, `plasma.nix`, `home.nix`) |
| `system/<os>/<host>/hosts.nix` | ホスト固有の設定 |
| `packages/` | 自作derivation |

## パッケージ

- 配置先の指定がない場合、対象ホストの`hosts.nix`へ追加
- 全ホストへ配布される設定(`claude/settings.json`のhook等)が実行時に呼び出すコマンドのパッケージは`modules/common.nix`へ追加
- パッケージ一覧ではGUIアプリを`# GUI`コメント以下に配置
- 自作derivationは`packages/<name>/default.nix`として作成し、`packages/default.nix`のoverlayへ登録する。overlayは両OSの共通設定で`nixpkgs.overlays`として読み込まれる

## skill

- 外部skillは`modules/skills.nix`で`agents-nix`のinputから参照
- 自作skillは`agents/skills/<name>`へ配置し、`modules/skills.nix`から参照
- 本人の文章や語彙を含むskill(`personal-vocabulary`)は非公開レポジトリのdotfiles-assetsの`skills/<name>`へ配置し、`modules/skills.nix`からinputの`dotfiles-assets`経由で参照

## OS間の共有

- `modules/`はdarwinとNixOSの双方で評価される。片方のOSにのみ存在するオプションやパッケージを記述すると、もう一方のflakeで評価エラーが発生する
- OS固有の設定は`modules/darwin.nix`または`system/<os>/_common/`へ記述

## ホストの追加

- `flake.nix`の`darwinConfigurations`または`nixosConfigurations`へ属性を追加し、`system/<os>/<host>/hosts.nix`を作成
- 属性名は`task apply`が使用するホスト名(macOSは`scutil --get LocalHostName`, NixOSは`hostname`の出力)と一致させる。`task apply`は該当ホスト名でflakeの属性を選択するため、不一致の場合は適用できない
