# ファイルの配置と参照

## ホームディレクトリへの配置

- ツールの設定ファイルは`link`ヘルパで配置する。`link`は`modules/home.nix`, `system/darwin/_common/home.nix`, `system/nixos/_common/home.nix`の`let`内でそれぞれ定義され、`config.lib.file.mkOutOfStoreSymlink`によってレポジトリ内のファイルへのシンボリックリンクを作成する
- `~`配下は`home.file."<ホームからのパス>".source = link "<レポジトリ内のパス>";`, `~/.config`配下は`xdg.configFile."<パス>".source = link "<レポジトリ内のパス>";`と記述する
- `link`で配置したファイルの編集は再適用なしで反映される。リンクの追加, 削除, リンク先変更は適用を実行するまで反映されない
- 短い内容や生成する内容は`.text`で記述する(例: `.cursor/hooks.json`は`builtins.toJSON`で生成)
- ツールが同一ディレクトリへ実行時にファイルを書き込む場合(例: opencodeの`node_modules`)、ディレクトリ単位ではなくファイル単位でリンクする
- 配置先に既存ファイルが存在する場合、home-managerが拡張子`.before-home-manager`を付与して退避する(`backupFileExtension`の設定による)

## Nixからのレポジトリ内ファイル参照

- Nixのパスリテラル(`../../../packages`, `../../../mozkey/config.textproto`等)は記述元のファイルからの相対パスとして解決される
- flakeはgitの追跡対象ファイルのみを参照できる。パスリテラルや`imports`で参照する新規ファイルが未追跡の場合、評価時にファイルが見つからないエラーが発生する
- 新規ファイルの作成後は`git add -N <file>`で追跡対象へ追加してから評価する。`-N`はインデックスへ内容を登録しないため、コミット対象は変化しない
- `link`は文字列の絶対パスを使用し、Nixストアへコピーしない。そのため`link`のみで参照するファイルは追跡対象へ追加しなくても評価できる
