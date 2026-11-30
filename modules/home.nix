{
  config,
  pkgs,
  ...
}:

let
  dotfiles = "${config.home.homeDirectory}/dotfiles";
  # リポジトリ内ファイルへの直接リンク, 編集が即時反映
  link = path: config.lib.file.mkOutOfStoreSymlink "${dotfiles}/${path}";
  # diffview.nvim保守版フォーク
  diffview-plus = pkgs.vimUtils.buildVimPlugin {
    pname = "diffview-plus";
    version = "0-unstable-2026-10-13";
    src = pkgs.fetchFromGitHub {
      owner = "dlyongemallo";
      repo = "diffview.nvim";
      rev = "5ec4af8064924259f72c27f7d1e051a5bd643edf";
      hash = "sha256-ybPmLOP8MmkToG6oj07z4vzlZNuQkwCQsxFnlW3sQ+0=";
    };
    doCheck = false;
  };
  shepherd-nvim = pkgs.vimUtils.buildVimPlugin {
    pname = "shepherd-nvim";
    version = "0-unstable-2026-07-11";
    src = pkgs.fetchgit {
      url = "https://codeberg.org/SOM38/shepherd.nvim";
      rev = "6f71c4e3d2ab91c2c1adc69957b65df07c26fd03";
      hash = "sha256-qJ2ttlayfAauKxIsNb/QAwkM3oLhj4IbD00IJsrksFo=";
    };
    doCheck = false;
  };
in
{
  imports = [ ./skills.nix ];

  home.sessionVariables = {
    SSH_AUTH_SOCK = "$HOME/.1password/agent.sock";
    # nixストアは書き込み不可, npmグローバルは専用ディレクトリ
    NPM_CONFIG_PREFIX = "$HOME/.npm-global";
  };

  home.sessionPath = [
    "$HOME/.npm-global/bin"
    "$HOME/.local/bin"
  ];

  home.file = {
    # skills実体
    ".claude/skills".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/.agents/skills";
    # 共通指示, opencode, Codex側はAGENTS.mdとして参照
    ".claude/CLAUDE.md".source = link "agents/AGENTS.md";
    ".claude/settings.json".source = link "claude/settings.json";
    ".claude/output-styles".source = link "claude/output-styles";
    ".claude/agents".source = link "claude/agents";
    ".zshrc".source = link "zsh/zshrc";
    ".zshenv".source = link "zsh/zshenv";
    ".zprofile".source = link "zsh/zprofile";
    ".gitconfig".source = link "git/gitconfig";
    ".pi/agent/settings.json".source = link "pi/settings.json";
    ".pi/agent/models.json".source = link "pi/models.json";
    ".pi/agent/extensions/human-ask.ts".source = link "pi/extensions/human-ask.ts";
    ".pi/agent/extensions/pi-permission-system/config.json".source = link "pi/extensions/pi-permission-system/config.json";
    ".pi/agent/extensions/pi-permission-classifier/config.json".source = link "pi/extensions/pi-permission-classifier/config.json";
    ".codex/AGENTS.md".source = link "agents/AGENTS.md";
    ".dsh/AGENTS.md".source = link "agents/AGENTS.md";
    # dshプロファイル設定
    ".dsh/profiles/desktop/cordis.patch.yml".source = link "dsh/cordis.patch.yml";
    ".dsh/profiles/desktop/package.json".source = link "dsh/package.json";
    ".dsh/profiles/desktop/pnpm-workspace.yaml".source = link "dsh/pnpm-workspace.yaml";
    # 追加コメント確認, afterFileEditで記録, stopで差し戻し
    ".cursor/hooks.json".text = builtins.toJSON {
      version = 1;
      hooks = {
        afterFileEdit = [ { command = "python3 ${dotfiles}/agents/hooks/check-comment.py"; } ];
        stop = [ { command = "python3 ${dotfiles}/agents/hooks/check-comment.py"; } ];
      };
    };
  };

  programs.neovim = {
    enable = true;
    withRuby = false;
    withPython3 = false;
    plugins = with pkgs.vimPlugins; [
      catppuccin-nvim
      diffview-plus
      gitsigns-nvim
      nvim-lspconfig
      nvim-treesitter.withAllGrammars
      nvim-web-devicons
      plenary-nvim
      shepherd-nvim
      telescope-fzf-native-nvim
      telescope-nvim
    ];
    initLua = ''require("config")'';
  };
  xdg.configFile."nvim/lua/config".source = link "nvim/lua/config";

  xdg.configFile."git/ignore".source = link "git/ignore";
  # ファイル単位リンク, node_modules等の実行時生成物はopencode管理
  xdg.configFile."opencode/AGENTS.md".source = link "agents/AGENTS.md";
  xdg.configFile."opencode/plugins/check-style.js".source = link "agents/hooks/opencode-check-style.js";
  xdg.configFile."opencode/plugins/check-comment.js".source = link "agents/hooks/opencode-check-comment.js";
  xdg.configFile."opencode/opencode.jsonc".source = link "opencode/opencode.jsonc";
  xdg.configFile."opencode/tui.json".source = link "opencode/tui.json";
}
