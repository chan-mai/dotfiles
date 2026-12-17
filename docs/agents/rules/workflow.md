# コミットと記述の規約

## コミット

- コミットメッセージはConventional Commitsに従い、typeは英語, 説明は日本語で記述する(例: `feat: cf-cli追加`, `fix: codex 0.162.1ビルド失敗`)
- flake.lock更新のコミットメッセージは`chore(deps): update <darwin|nixos> flake.lock`とする(`task apply:update`が生成する形式)

## 命名

- 独自に作成するファイルとディレクトリはkebab-caseで命名する(例: `packages/coderabbit-cli`, `agents/hooks/check-comment.py`)
- ツールが指定する名前(`flake.nix`, `Taskfile.yaml`, `config.ghostty`等)と`hosts.nix`は変更せず使用する

## コメントと書式

- upstreamの修正待ち等の一時的な回避策には`NOTE:`で始まるコメントを付与し、解除条件を記述する(例: `# NOTE: nixpkgs#587711マージまでの仮対応`)
- Nixファイルのインデントは2スペースとする。フォーマッタは未設定のため、既存の記述様式に合わせる
