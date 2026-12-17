# 検証と適用

## 検証

- 以下の`<host>`はflakeの属性名を指す
- 変更後は評価によって検証する。評価は作業中ホストのOSを問わず、双方のflakeに対して実行できる
  - darwin: `nix eval --raw ./system/darwin#darwinConfigurations.<host>.config.system.build.toplevel.drvPath`
  - NixOS: `nix eval --raw ./system/nixos#nixosConfigurations.<host>.config.system.build.toplevel.drvPath`
- `modules/`と`packages/`を変更した場合は双方, `system/darwin/`を変更した場合はdarwin, `system/nixos/`を変更した場合はNixOSを評価する
- 作業中ホストと同一OSのflakeはビルドまで確認する。sudoは不要であり、システムへは適用されない。カレントディレクトリに`result`シンボリックリンクが作成される(`.gitignore`で除外済み)
  - macOS: `darwin-rebuild build --flake ./system/darwin#<host>`
  - NixOS: `nixos-rebuild build --flake ./system/nixos#<host>`
- 作業中ホストと異なるOSのflakeは評価までにとどめる。ビルドには対象OSのビルダが必要となる
- `packages/`のderivationは単体で評価できる: `nix eval --raw ./system/<os>#<os>Configurations.<host>.pkgs.<name>.drvPath`(`<os>`は`darwin`または`nixos`)

## 適用とflake.lockの更新

- `task apply`はsudoで`darwin-rebuild switch`または`nixos-rebuild switch`を実行し、システムを変更する。ユーザの許可を得てから実行する
- `task update`はflake.lockを更新して適用する。`task apply:update`はさらにflake.lockをコミットしてpushする。いずれもユーザの許可を得てから実行する
- flake.lockは上記のコマンドを用いて更新する
