{
  lib,
  stdenvNoCC,
  fetchurl,
  undmg,
}:

stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "dsh-desktop";
  version = "0.3.0-rc.1";

  src = fetchurl {
    url = "https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg";
    hash = "sha256-EN5pT1MFZFHfq4zHOrB86Ah1mu0Lc6C1fy15ej8B7uw=";
  };

  nativeBuildInputs = [ undmg ];

  sourceRoot = ".";

  installPhase = ''
    runHook preInstall
    mkdir -p $out/Applications
    cp -R "DeepSeek Harness.app" $out/Applications/
    runHook postInstall
  '';

  meta = {
    description = "DeepSeek harness desktop app";
    homepage = "https://www.deepseek.com/harness/";
    license = lib.licenses.unfree;
    platforms = [ "aarch64-darwin" ];
  };
})
