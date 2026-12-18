{
  description = "dotfiles darwin configuration";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    # NOTE: b3d 5.3.1依存のjolt-physicsがdarwinでビルドがコケる
    nixpkgs-blender.url = "github:NixOS/nixpkgs/9397dcb09c9598a33509fbc0cce699bd4e6c84d5";
    nix-darwin = {
      url = "github:nix-darwin/nix-darwin/master";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    dotfiles-assets = {
      url = "github:chan-mai/dotfiles-assets";
      flake = false;
    };
    agents-nix = {
      url = "github:sudosubin/agents.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      nixpkgs-blender,
      nix-darwin,
      home-manager,
      dotfiles-assets,
      agents-nix,
    }:
    {
      darwinConfigurations."M4-Max" = nix-darwin.lib.darwinSystem {
        specialArgs = { inherit nixpkgs-blender; };
        modules = [
          ../../modules/common.nix
          ../../modules/darwin.nix
          ./_common/darwin.nix
          ./m4-max/hosts.nix
          home-manager.darwinModules.home-manager
          {
            home-manager.useGlobalPkgs = true;
            home-manager.useUserPackages = true;
            home-manager.backupFileExtension = "before-home-manager";
            home-manager.extraSpecialArgs = { inherit agents-nix dotfiles-assets; };
            home-manager.users.mq1 = import ./_common/home.nix;
          }
        ];
      };
    };
}
