# dotfiles

nix-darwin(macOS)とNixOSの設定をhome-managerと併せて管理するレポジトリです。flakeは`system/darwin/flake.nix`と`system/nixos/flake.nix`の2つで構成されます。

## 共通設定と本レポジトリ用ルールの区別

- `agents/`と`claude/`は全プロジェクト共通のエージェント設定
- `agents/AGENTS.md`は`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.dsh/AGENTS.md`, `~/.config/opencode/AGENTS.md`へリンクされ、全プロジェクトで読み込まれる
- 本レポジトリのみに適用するルールはレポジトリ直下の`AGENTS.md`と`docs/agents/rules/`へ記述

## ルール文書

作業内容が該当する場合、作業開始前に対応する文書を参照してください。

- Nix設定の追加・変更, パッケージ追加, ホスト追加: `docs/agents/rules/configuration.md`
- ホームディレクトリへの設定ファイル配置, Nixからのレポジトリ内ファイル参照: `docs/agents/rules/files.md`
- 変更の検証, 設定の適用, flake.lockの更新: `docs/agents/rules/testing.md`
- APIキー等の秘密情報の扱い: `docs/agents/rules/security.md`
- コミット, ファイル命名, コメント記述, コード整形: `docs/agents/rules/workflow.md`
