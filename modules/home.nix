{
  config,
  pkgs,
  ...
}:

let
  dotfiles = "${config.home.homeDirectory}/dotfiles";
  # レポジトリ内ファイルへの直接リンク, 編集が即時反映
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
    # 読み取り専用overlay, ~/.omp/agent/config.ymlはomp管理
    PI_CONFIG_FILES = "${dotfiles}/omp/config.yml";
  };

  home.sessionPath = [
    "$HOME/.npm-global/bin"
    "$HOME/.local/bin"
  ];

  home.file = {
    # skills実体
    ".claude/skills".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/.agents/skills";
    # 共通指示, Codex側はAGENTS.mdとして参照
    ".claude/CLAUDE.md".source = link "agents/AGENTS.md";
    ".claude/settings.json".source = link "claude/settings.json";
    ".claude/output-styles".source = link "claude/output-styles";
    ".claude/agents".source = link "claude/agents";
    # ZDOTDIR, ~/.zshrc等は(nix管理外の)インストーラ追記用
    ".config/zsh/.zshrc".source = link "zsh/zshrc";
    ".config/zsh/.zshenv".source = link "zsh/zshenv";
    ".config/zsh/.zprofile".source = link "zsh/zprofile";
    ".gitconfig".source = link "git/gitconfig";
    ".codex/AGENTS.md".source = link "agents/AGENTS.md";
    ".omp/agent/AGENTS.md".source = link "agents/AGENTS.md";
    ".omp/agent/APPEND_SYSTEM.md".source = link "omp/APPEND_SYSTEM.md";
    ".omp/agent/config.yml".source = link "omp/settings.yml";
    ".omp/agent/models.yml".source = link "omp/models.yml";
    ".omp/agent/smart-approve.json".source = link "omp/smart-approve.json";
    ".omp/agent/git-guard.json".source = link "omp/git-guard.json";
    ".omp/agent/agents/ja-writer.md".source = link "omp/agents/ja-writer.md";
    ".omp/agent/agents/frontend.md".source = link "omp/agents/frontend.md";
    ".omp/agent/agents/visual.md".source = link "omp/agents/visual.md";
    ".omp/agent/agents/backend.md".source = link "omp/agents/backend.md";
    ".omp/agent/agents/architect.md".source = link "omp/agents/architect.md";
    ".omp/agent/extensions/omp-agent-hooks.ts".source = link "agents/hooks/omp-agent-hooks.ts";
    ".omp/agent/extensions/herdr-omp-agent-state.ts".source = link "agents/hooks/herdr-omp-agent-state.ts";
    ".omp/agent/extensions/herdr-dialog-state.ts".source = link "omp/extensions/herdr-dialog-state.ts";
    ".omp/agent/extensions/hide-session-title.ts".source = link "omp/extensions/hide-session-title.ts";
    ".omp/agent/extensions/clickable-approval.ts".source = link "omp/extensions/clickable-approval.ts";
    ".omp/agent/extensions/git-guard.ts".source = link "omp/extensions/git-guard.ts";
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
}
