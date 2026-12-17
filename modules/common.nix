{ pkgs, ... }:

{
  environment.systemPackages = with pkgs; [
    age
    ansible
    argocd
    awscli2
    btop
    claude-code
    codex-custom
    cmake
    dotslash
    fastfetch
    ffmpeg
    gh
    go
    go-task
    (google-cloud-sdk.withExtraComponents (
      with google-cloud-sdk.components;
      [
        beta
        config-connector
      ]
    ))
    herdr
    # 応答文検査hook用
    ja-prose-python
    (textlint.withPackages [
      textlint-rule-preset-ai-words-ja
      textlint-rule-preset-ja-technical-writing
    ])
    just
    k3d
    kubectl
    kubelogin-oidc
    kubernetes-helm
    kustomize
    lua-language-server
    mkcert
    mysql84
    nil
    nixfmt
    nodejs_26
    opencode
    osv-scanner
    oxipng
    pi-coding-agent
    pnpm
    poppler-utils
    postgresql
    prettier
    pyright
    python3
    rdap
    ripgrep
    ruff
    rustup
    shfmt
    sops
    sshpass
    ssm-session-manager-plugin
    stylua
    terraform
    terraform-ls
    typescript-language-server
    uv
    wasm-pack
    wrangler
    yaml-language-server
    # curl-cffi 0.15はdarwinビルド不可, unstable到達後に除外解除
    (yt-dlp.overridePythonAttrs (old: {
      dependencies = builtins.filter (d: (d.pname or "") != "curl-cffi") old.dependencies;
    }))
    # GUI
    dbeaver-bin
    google-chrome
    # スケール1未満のクリック位置ずれ回避(crbug 438038776)
    (vscode.override {
      commandLineArgs = lib.optionalString stdenv.hostPlatform.isLinux "--disable-features=WaylandFractionalScaleV1";
    })
    wireshark
  ];

  fonts.packages = with pkgs; [
    fira-code
    nerd-fonts.blex-mono
    noto-fonts-cjk-sans
    source-han-code-jp
  ];

  programs.zsh.shellInit = ''
    export ZDOTDIR="$HOME/.config/zsh"
  '';
}
