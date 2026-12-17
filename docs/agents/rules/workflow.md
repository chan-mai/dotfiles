# コミットと記述の規約

## コミット

- コミットメッセージはConventional Commitsに従い、typeは英語, 説明は日本語で記述する(例: `feat: cf-cli追加`, `fix: codex 0.162.1ビルド失敗`)
- flake.lock更新のコミットメッセージは`chore(deps): update <darwin|nixos> flake.lock`とする(`task apply:update`が生成する形式)

## 命名

- 独自に作成するファイルとディレクトリはkebab-caseで命名する(例: `packages/coderabbit-cli`, `agents/hooks/check-comment.py`)
- ツールが指定する名前(`flake.nix`, `Taskfile.yaml`, `config.ghostty`等)と`hosts.nix`は変更せず使用する

## コメントと書式

- upstreamの修正待ち等の一時的な回避策には`NOTE:`で始まるコメントを付与し、解除条件を記述する(例: `# NOTE: nixpkgs#587711マージまでの仮対応`)
- Nix, シェルスクリプト, Lua, Pythonのファイルを変更した後は`task fmt`で整形する。対象はgit管理下のファイルのため、新規ファイルは`git add -N`してから実行する
- 整形設定は`@chan-mai/oxc-config`(タブ, シングルクォート, 幅140)に合わせている。Nixは`nixfmt`がタブ非対応のため2スペースとする
- `agents/hooks/herdr-*`はherdrが再インストール時に上書きするため、整形の対象外とする
