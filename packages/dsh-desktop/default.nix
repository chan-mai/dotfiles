{
  lib,
  stdenvNoCC,
  fetchurl,
  undmg,
}:

stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "dsh-desktop";
  version = "0.2.2-rc.5";

  src = fetchurl {
    url = "https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg";
    hash = "sha256-olfe0/vLkhHV6gMpzsaKB7vQWlyqpz/UZpPAKqAsUuk=";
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
