# 秘密情報

- APIキー等の秘密情報はレポジトリ外の`~/.secrets.zsh`に配置されている。`zsh/zshrc`, `claude/settings.json`の`apiKeyHelper`, `system/darwin/_common/darwin.nix`のlaunchd agentはこのファイルから値を読み込む
- 秘密情報が必要な設定は実行時に`~/.secrets.zsh`を読み込む構成で記述する。秘密情報の値をレポジトリ内のファイルへ記述しない
- Nixストアのファイルは全ユーザが読み取り可能である。秘密情報をNix式へ記述したり、`builtins.readFile`等でストアへ取り込んだりしない
- SSHエージェントには1Passwordを使用する(`SSH_AUTH_SOCK`は`~/.1password/agent.sock`)
