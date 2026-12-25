# Controle TV Sony

Controle remoto pelo Wi-Fi para a Sony Bravia KDL-40HX755. Deve servir também em outras Bravia de 2010 a 2012, que usam o mesmo protocolo (CERS/IRCC).

## Instalar no Android

1. No celular, baixe o [controle-tv.apk](https://github.com/Amarildo-Cunha/controle-tv-sony/releases/latest/download/controle-tv.apk).
2. Abra o arquivo e permita a instalação.
3. Com a TV ligada e no mesmo Wi-Fi, toque em **Procurar a TV na rede** e depois em **Parear**.
4. Confirme na TV, ou digite o PIN que ela mostrar.

Precisa do Android 8 ou mais novo.

## Limitações

- O app desliga a TV, mas em geral não liga: em standby, a maioria desses modelos corta a rede.
- O botão Desligar pede dois toques, para evitar acidente.

## No PC

`node controle-tv-pc.js` abre o mesmo controle numa página, que outros aparelhos da rede também podem usar.

## Desenvolvimento

Cada envio para `main` testa o protocolo e o app contra uma TV simulada, compila e publica o APK. A chave de assinatura vem dos segredos `CHAVE` (arquivo .jks em base64, alias `controletv`) e `CHAVE_SENHA`. Sem eles, cada compilação usa uma chave temporária, e para atualizar é preciso desinstalar a versão anterior. Para lançar uma versão, aumente `versionCode` e `versionName` em `app/build.gradle`.
