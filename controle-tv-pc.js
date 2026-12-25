'use strict';
/*
 * Controle remoto pelo celular para Sony Bravia KDL-40HX755
 * (e outras Bravia 2010-2012 com protocolo CERS/IRCC).
 *
 * Uso:   node controle-tv.js
 * Abrir: http://localhost:8080 (no proprio aparelho)
 *        ou o endereco de rede que aparece no terminal (de outro celular).
 *
 * Nao usa nenhum pacote externo. Porta diferente: PORTA=9000 node controle-tv.js
 */
const http = require('http');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dgram = require('dgram');

const PORTA = Number(process.env.PORTA) || 8080;
const ARQ = path.join(os.homedir(), '.controle-tv.json');
const NOME = 'Controle Celular';
const SERVICO = 'urn:schemas-sony-com:service:IRCC:1';

// ---------- configuracao salva ----------
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { /* primeira vez */ }
if (!cfg.id) {
  // Identidade fixa deste controle: a TV autoriza por ela.
  const b = crypto.randomBytes(6);
  b[0] = (b[0] & 0xfc) | 0x02;
  cfg.id = 'MediaRemote:' + [...b].map(x => x.toString(16).padStart(2, '0')).join('-');
}
function salvar() {
  try { fs.writeFileSync(ARQ, JSON.stringify(cfg, null, 2), { mode: 0o600 }); }
  catch (e) { console.log('Nao consegui salvar a configuracao:', e.message); }
}
salvar();

// ---------- codigos padrao (usados se a TV nao informar a propria lista) ----------
function cod(cat, disp, fun) {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(cat, 0); b.writeUInt32BE(disp, 4); b.writeUInt32BE(fun, 8); b[12] = 3;
  return b.toString('base64');
}
const PADRAO = {
  PowerOff: cod(1, 1, 47), VolumeUp: cod(1, 1, 18), VolumeDown: cod(1, 1, 19), Mute: cod(1, 1, 20),
  ChannelUp: cod(1, 1, 16), ChannelDown: cod(1, 1, 17), Input: cod(1, 1, 37), Display: cod(1, 1, 58),
  Home: cod(1, 1, 96), Confirm: cod(1, 1, 101), Up: cod(1, 1, 116), Down: cod(1, 1, 117),
  Left: cod(1, 1, 52), Right: cod(1, 1, 51), Return: cod(2, 151, 35), Options: cod(2, 151, 54),
  Play: cod(2, 151, 26), Pause: cod(2, 151, 25), Stop: cod(2, 151, 24),
  Rewind: cod(2, 151, 27), Forward: cod(2, 151, 28),
  Red: cod(2, 151, 37), Green: cod(2, 151, 38), Yellow: cod(2, 151, 39), Blue: cod(2, 151, 36),
  Hdmi1: cod(2, 26, 90), Hdmi2: cod(2, 26, 91), Hdmi3: cod(2, 26, 92), Hdmi4: cod(2, 26, 93),
  Dot: cod(2, 151, 29), Enter: cod(1, 1, 11),
};
for (let n = 0; n < 10; n++) PADRAO['Num' + n] = cod(1, 1, (n + 9) % 10);

function codigoDe(nome) {
  const alvo = nome.toLowerCase();
  for (const t of [cfg.comandos || {}, PADRAO]) {
    const k = Object.keys(t).find(x => x.toLowerCase() === alvo);
    if (k) return t[k];
  }
  return null;
}

// ---------- conversa com a TV ----------
class Erro extends Error { constructor(tipo, msg) { super(msg); this.tipo = tipo; } }

function pedir(url, { metodo = 'GET', corpo, cab = {}, tempo = 5000 } = {}) {
  return new Promise((ok, falha) => {
    const h = { 'X-CERS-DEVICE-ID': cfg.id, 'X-CERS-DEVICE-INFO': NOME, ...cab };
    if (cfg.pin) h.Authorization = 'Basic ' + Buffer.from(':' + cfg.pin).toString('base64');
    if (corpo) h['Content-Length'] = Buffer.byteLength(corpo);
    const r = http.request(url, { method: metodo, headers: h, agent: false }, res => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', c => { d += c; });
      res.on('error', () => falha(new Erro('offline', 'A TV interrompeu a resposta.')));
      res.on('end', () => {
        clearTimeout(t);
        if (res.statusCode === 401) return falha(new Erro('pin', 'Digite o PIN que aparece na TV.'));
        if (res.statusCode === 403) return falha(new Erro('parear', 'A TV ainda não autorizou este controle. Faça o pareamento.'));
        if (res.statusCode >= 400) return falha(new Erro('tv', 'A TV recusou o pedido (HTTP ' + res.statusCode + ').'));
        ok(d);
      });
    });
    const t = setTimeout(() => r.destroy(new Error('tempo esgotado')), tempo);
    r.on('error', () => { clearTimeout(t); falha(new Erro('offline', 'A TV não respondeu. Ela está ligada e no mesmo Wi-Fi?')); });
    r.end(corpo);
  });
}

const desescapar = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function atributos(tag) {
  const o = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) o[m[1]] = desescapar(m[3] ?? m[4]);
  return o;
}
function texto(xml, nome) {
  const m = xml.match(new RegExp('<(?:\\w+:)?' + nome + '(?:\\s[^>]*)?>([^<]*)<'));
  return m ? desescapar(m[1].trim()) : null;
}
// Os enderecos vem da propria TV, mas so aceitamos falar com o IP dela.
function naTv(url, base) {
  const u = new URL(url, base);
  u.hostname = cfg.ip;
  return u.href;
}

async function descobrir() {
  const raiz = `http://${cfg.ip}`;
  const a = {
    registro: raiz + '/cers/api/register',
    lista: raiz + '/cers/api/getRemoteCommandList',
    ircc: raiz + '/IRCC', modo: 1,
  };
  let acoes = raiz + '/cers/ActionList.xml';
  for (const u of [`${raiz}:50001/Ircc.xml`, `${raiz}/cers/Ircc.xml`, `${raiz}:52323/dmr.xml`]) {
    let x;
    try { x = await pedir(u, { tempo: 3000 }); } catch { continue; }
    cfg.modelo = texto(x, 'modelName') || cfg.modelo;
    for (const s of x.matchAll(/<(?:\w+:)?service>([\s\S]*?)<\/(?:\w+:)?service>/g)) {
      const c = texto(s[1], 'controlURL');
      if (texto(s[1], 'serviceType') === SERVICO && c) a.ircc = naTv(c, u);
    }
    const l = texto(x, 'X_CERS_ActionList_URL');
    if (l) { acoes = naTv(l, u); break; }
  }
  try {
    const x = await pedir(acoes, { tempo: 3000 });
    for (const m of x.matchAll(/<(?:\w+:)?action\s[^>]*>/g)) {
      const t = atributos(m[0]);
      if (!t.url) continue;
      if (t.name === 'register') { a.registro = naTv(t.url, acoes); a.modo = Number(t.mode) || 1; }
      if (t.name === 'getRemoteCommandList') a.lista = naTv(t.url, acoes);
    }
  } catch { /* ficam os enderecos padrao */ }
  cfg.api = a;
  salvar();
}

async function parear(pin) {
  if (!cfg.ip) throw new Erro('ip', 'Informe o IP da TV primeiro.');
  await descobrir();
  if (pin) cfg.pin = pin; else delete cfg.pin;
  const q = new URLSearchParams({ name: NOME, registrationType: 'initial', deviceId: cfg.id });
  if (cfg.api.modo >= 3) q.set('wolSupport', 'true');
  const sep = cfg.api.registro.includes('?') ? '&' : '?';
  try {
    // A TV pode segurar a resposta ate alguem confirmar na tela.
    await pedir(cfg.api.registro + sep + q, { tempo: 60000 });
  } catch (e) {
    if (e.tipo === 'pin' && pin) throw new Erro('pin', 'PIN não aceito. Confira o número na TV.');
    if (e.tipo === 'parear') throw new Erro('parear', 'A TV recusou. Abra na TV: Configurações > Rede > Configuração de Rede Doméstica > dispositivo remoto/registro, e tente de novo.');
    throw e;
  }
  cfg.pareado = true;
  salvar();
  try {
    const x = await pedir(cfg.api.lista);
    const c = {};
    for (const m of x.matchAll(/<(?:\w+:)?command\s[^>]*>/g)) {
      const t = atributos(m[0]);
      if (t.name && /^[A-Za-z0-9+/]+=*$/.test(t.value || '') && (t.type || 'ircc').toLowerCase() === 'ircc') c[t.name] = t.value;
    }
    if (Object.keys(c).length) cfg.comandos = c;
    salvar();
  } catch (e) {
    if (e.tipo === 'parear' || e.tipo === 'pin') { cfg.pareado = false; salvar(); throw e; }
  }
}

let fila = Promise.resolve();
function enviar(nome) {
  const codigo = codigoDe(nome);
  if (!codigo) return Promise.reject(new Erro('tv', 'Comando desconhecido: ' + nome));
  const corpo = '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    `<u:X_SendIRCC xmlns:u="${SERVICO}"><IRCCCode>${codigo}</IRCCCode></u:X_SendIRCC></s:Body></s:Envelope>`;
  const p = fila.then(async () => {
    if (!cfg.ip) throw new Erro('ip', 'Informe o IP da TV primeiro.');
    const r = await pedir(cfg.api?.ircc || `http://${cfg.ip}/IRCC`, {
      metodo: 'POST', corpo,
      cab: { SOAPACTION: `"${SERVICO}#X_SendIRCC"`, 'Content-Type': 'text/xml; charset="utf-8"' },
    });
    if (r.includes('UPnPError')) throw new Erro('tv', 'A TV não aceitou esse botão agora.');
  });
  fila = p.catch(() => {});
  return p;
}

// ---------- procurar a TV na rede ----------
function ipLocal() {
  // Funciona tambem no Termux, onde os.networkInterfaces() pode ser bloqueado.
  return new Promise(ok => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => { try { s.close(); } catch {} ok(null); });
    s.connect(53, '192.168.255.254', () => { const a = s.address().address; s.close(); ok(a); });
  });
}
function portaAberta(ip, porta) {
  return new Promise(ok => {
    const s = net.connect({ host: ip, port: porta });
    const fim = v => { s.destroy(); ok(v); };
    s.setTimeout(1200, () => fim(false));
    s.on('connect', () => fim(true));
    s.on('error', () => fim(false));
  });
}
async function procurar() {
  const meu = await ipLocal();
  if (!meu || !ipPrivado(meu)) throw new Erro('ip', 'Não consegui ver a rede. Digite o IP da TV.');
  const base = meu.split('.').slice(0, 3).join('.');
  const achadas = [];
  const ips = Array.from({ length: 254 }, (_, i) => `${base}.${i + 1}`).filter(i => i !== meu);
  for (let i = 0; i < ips.length; i += 64) {
    await Promise.all(ips.slice(i, i + 64).map(async ip => {
      if (!await portaAberta(ip, 52323)) return;
      let nome = 'Sony';
      try {
        const x = await pedir(`http://${ip}:52323/dmr.xml`, { tempo: 3000 });
        if (!/sony/i.test(x)) return;
        nome = texto(x, 'modelName') || texto(x, 'friendlyName') || nome;
      } catch { /* porta da Bravia aberta, segue como candidata */ }
      achadas.push({ ip, nome });
    }));
  }
  return achadas;
}
function ipPrivado(ip) {
  if (net.isIPv4(ip) === false) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

async function enderecoRede() {
  const ip = await ipLocal();
  return ip && ipPrivado(ip) ? `http://${ip}:${PORTA}` : '';
}

// ---------- pagina ----------
const estado = async () => ({ rede: await enderecoRede(), ip: cfg.ip || '', modelo: cfg.modelo || '', pareado: !!cfg.pareado, comandos: Object.keys(cfg.comandos || {}) });

const ICONE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#15181d"/><rect x="176" y="72" width="160" height="368" rx="44" fill="#2b313a"/><circle cx="256" cy="204" r="46" fill="none" stroke="#e8eaed" stroke-width="16"/><circle cx="256" cy="118" r="14" fill="#ff6b5e"/><g fill="#9aa4b1"><circle cx="220" cy="310" r="13"/><circle cx="256" cy="310" r="13"/><circle cx="292" cy="310" r="13"/><circle cx="220" cy="356" r="13"/><circle cx="256" cy="356" r="13"/><circle cx="292" cy="356" r="13"/></g></svg>';
const MANIFESTO = JSON.stringify({
  name: 'Controle da TV', short_name: 'Controle TV', start_url: '/', display: 'standalone',
  background_color: '#15181d', theme_color: '#15181d',
  icons: [{ src: '/icone.svg', sizes: 'any', type: 'image/svg+xml' }],
});

const PAGINA = String.raw`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#15181d"><title>Controle da TV</title>
<link rel="manifest" href="/manifesto.json"><link rel="icon" href="/icone.svg">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
[hidden]{display:none!important}
body{margin:0;background:#15181d;color:#e8eaed;font:16px/1.4 system-ui,sans-serif}
main{max-width:400px;margin:0 auto;padding:14px 18px 40px;display:grid;gap:18px}
header{display:flex;justify-content:space-between;align-items:center;gap:12px}
h1{font-size:17px;margin:0;font-weight:600}
button{font:inherit;color:inherit;background:#2b313a;border:0;border-radius:14px;min-height:52px;padding:6px;touch-action:manipulation;user-select:none;-webkit-user-select:none;cursor:pointer}
button:active{background:#465060}
button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #7db4ff;outline-offset:2px}
button:disabled{opacity:.5}
.desl{background:#b3372c;padding:6px 18px;font-weight:600}
.desl:active{background:#d4493c}
.g3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.g4{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.setas{display:grid;grid-template-columns:repeat(3,76px);grid-template-rows:repeat(3,76px);justify-content:center;gap:6px;background:#1f242b;border-radius:50%;width:264px;height:264px;margin:0 auto;align-content:center}
.setas button{font-size:22px;min-height:0;background:none}
.setas button:active{background:#465060}
.setas .ok{background:#e8eaed;color:#15181d;border-radius:50%;font-weight:700;font-size:20px}
.setas .ok:active{background:#aeb6c1}
.pilha{display:grid;background:#2b313a;border-radius:18px;text-align:center;overflow:hidden}
.pilha button{border-radius:0;font-size:24px;min-height:62px}
.pilha span{color:#aeb6c1;font-size:14px}
.meio{display:grid;gap:10px;align-content:center}
.num button{font-size:21px;font-weight:600}
.cor{min-height:30px}
#rede{margin:0;color:#c5ccd6}#rede b{color:#fff;font-size:19px;display:block;user-select:all}
#aviso{position:fixed;left:16px;right:16px;bottom:16px;max-width:400px;margin:auto;background:#fff;color:#15181d;padding:12px 16px;border-radius:12px}
.cfg{background:#1f242b;border-radius:16px;padding:16px;display:grid;gap:12px}
.cfg p{margin:0;color:#c5ccd6}
label{display:grid;gap:6px}
input{font:inherit;color:inherit;background:#15181d;border:1px solid #6b7686;border-radius:10px;padding:12px;width:100%}
.pri{background:#e8eaed;color:#15181d;font-weight:600}
.pri:active{background:#aeb6c1}
summary{padding:12px 0;cursor:pointer}
#todos{display:grid;grid-template-columns:1fr 1fr;gap:8px}
#todos button{font-size:14px;overflow-wrap:anywhere}
</style></head><body><main>
<header><h1 id="titulo">Controle da TV</h1><button class="desl" data-c="PowerOff">Desligar</button></header>

<p id="rede" hidden>No celular, no mesmo Wi-Fi, abra <b id="end"></b></p>

<section class="cfg" id="cfg" hidden>
  <p>Ligue a TV no mesmo Wi-Fi e informe o IP dela.</p>
  <button id="procurar">Procurar a TV na rede</button>
  <div id="achadas"></div>
  <label>IP da TV<input id="ip" inputmode="decimal" placeholder="192.168.0.50" autocomplete="off"></label>
  <label id="lpin" hidden>PIN mostrado na TV<input id="pin" inputmode="numeric" autocomplete="off"></label>
  <button class="pri" id="parear">Parear</button>
  <p id="msg" role="status"></p>
</section>

<div class="setas">
  <i></i><button data-c="Up" data-r aria-label="Para cima">▲</button><i></i>
  <button data-c="Left" data-r aria-label="Esquerda">◀</button><button class="ok" data-c="Confirm">OK</button><button data-c="Right" data-r aria-label="Direita">▶</button>
  <i></i><button data-c="Down" data-r aria-label="Para baixo">▼</button><i></i>
</div>
<div class="g3"><button data-c="Return">Voltar</button><button data-c="Home">Home</button><button data-c="Options">Opções</button></div>
<div class="g3">
  <div class="pilha"><button data-c="VolumeUp" data-r aria-label="Aumentar volume">+</button><span>Volume</span><button data-c="VolumeDown" data-r aria-label="Diminuir volume">−</button></div>
  <div class="meio"><button data-c="Mute">Mudo</button><button data-c="Input">Entrada</button><button data-c="Display">Info</button></div>
  <div class="pilha"><button data-c="ChannelUp" data-r aria-label="Próximo canal">+</button><span>Canal</span><button data-c="ChannelDown" data-r aria-label="Canal anterior">−</button></div>
</div>
<div class="g3 num" id="num"></div>
<div class="g4"><button data-c="Hdmi1">HDMI 1</button><button data-c="Hdmi2">HDMI 2</button><button data-c="Hdmi3">HDMI 3</button><button data-c="Hdmi4">HDMI 4</button></div>
<div class="g4"><button class="cor" style="background:#c0392b" data-c="Red" aria-label="Vermelho"></button><button class="cor" style="background:#2e8b57" data-c="Green" aria-label="Verde"></button><button class="cor" style="background:#d9a900" data-c="Yellow" aria-label="Amarelo"></button><button class="cor" style="background:#2f6fc4" data-c="Blue" aria-label="Azul"></button></div>
<div class="g3"><button data-c="Play">Play</button><button data-c="Pause">Pausa</button><button data-c="Stop">Parar</button></div>
<details id="mais" hidden><summary>Todos os botões da TV</summary><div id="todos"></div></details>
<button id="abrir">Configurar TV</button>
</main><div id="aviso" role="alert" hidden></div>
<script>
var $=function(i){return document.getElementById(i)};
['1','2','3','4','5','6','7','8','9','.','0','Enter'].forEach(function(n){
  var b=document.createElement('button');b.textContent=n==='Enter'?'Ir':n;
  b.dataset.c=n==='.'?'Dot':n==='Enter'?'Enter':'Num'+n;$('num').appendChild(b);
});
var relogio;
function avisar(t){$('aviso').textContent=t;$('aviso').hidden=false;clearTimeout(relogio);relogio=setTimeout(function(){$('aviso').hidden=true},4000)}
async function api(rota,dados){
  var r;
  try{r=await fetch('/api/'+rota,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(dados||{})})}
  catch(e){throw {tipo:'servidor',erro:'O programa do controle não está rodando.'}}
  var j=await r.json();if(!r.ok)throw j;return j;
}
var armado=0;
async function apertar(c){
  if(/power/i.test(c)&&Date.now()-armado>4000){armado=Date.now();avisar('Toque de novo para desligar. Depois, a TV só deve ligar pelo botão dela.');return false}
  armado=0;
  if(navigator.vibrate)navigator.vibrate(15);
  try{await api('tecla',{c:c});$('aviso').hidden=true;return true}
  catch(e){avisar(e.erro);if(e.tipo==='parear'||e.tipo==='ip'||e.tipo==='pin')$('cfg').hidden=false;return false}
}
var preso=null;
document.addEventListener('pointerdown',async function(ev){
  var b=ev.target.closest('[data-r]');if(!b||ev.button)return;
  var eu=preso={};
  if(!await apertar(b.dataset.c))return;
  await new Promise(function(k){setTimeout(k,350)});
  while(preso===eu){if(!await apertar(b.dataset.c))break;await new Promise(function(k){setTimeout(k,90)})}
});
['pointerup','pointercancel','blur'].forEach(function(n){window.addEventListener(n,function(){preso=null})});
document.addEventListener('visibilitychange',function(){preso=null});
document.addEventListener('contextmenu',function(e){if(e.target.closest('[data-c]'))e.preventDefault()});
document.addEventListener('click',function(ev){
  var b=ev.target.closest('[data-c]');if(!b)return;
  if(b.hasAttribute('data-r')&&ev.detail!==0)return; // toque ja tratado; teclado cai aqui
  apertar(b.dataset.c);
});
function mostrar(s,manter){
  $('titulo').textContent=s.modelo||'Controle da TV';
  if(s.rede&&location.hostname==='localhost'){$('end').textContent=s.rede;$('rede').hidden=false}
  if(s.ip)$('ip').value=s.ip;
  if(!manter)$('cfg').hidden=s.pareado;
  $('mais').hidden=!s.comandos.length;$('todos').textContent='';
  s.comandos.forEach(function(c){var b=document.createElement('button');b.textContent=c;b.dataset.c=c;$('todos').appendChild(b)});
}
$('abrir').onclick=function(){$('cfg').hidden=!$('cfg').hidden;scrollTo(0,0)};
$('procurar').onclick=async function(){
  this.disabled=true;$('msg').textContent='Procurando…';$('achadas').textContent='';
  try{
    var l=(await api('procurar')).tvs;
    $('msg').textContent=l.length?'':'Não achei. Veja o IP na TV, em Configurações > Rede, e digite aqui.';
    if(l.length)$('ip').value=l[0].ip;
    if(l.length>1)l.forEach(function(t){var b=document.createElement('button');b.textContent=t.nome+' · '+t.ip;b.style.width='100%';b.style.marginBottom='8px';b.onclick=function(){$('ip').value=t.ip};$('achadas').appendChild(b)});
    if(l.length===1)$('msg').textContent='Achei: '+l[0].nome+'. Agora toque em Parear.';
  }catch(e){$('msg').textContent=e.erro}
  this.disabled=false;
};
$('parear').onclick=async function(){
  this.disabled=true;$('msg').textContent='Olhe para a TV e confirme com o controle original, se ela pedir.';
  try{mostrar(await api('parear',{ip:$('ip').value.trim(),pin:$('pin').value.trim()}));$('msg').textContent='';$('lpin').hidden=true;$('pin').value='';avisar('Pareado. Teste o volume.')}
  catch(e){if(e.tipo==='pin')$('lpin').hidden=false;$('msg').textContent=e.erro}
  this.disabled=false;
};
api('estado').then(function(s){mostrar(s)}).catch(function(e){avisar(e.erro)});
</script></body></html>`;

// ---------- servidor ----------
const rotas = {
  estado: async () => estado(),
  procurar: async () => ({ tvs: await procurar() }),
  tecla: async d => { await enviar(String(d.c || '')); return { ok: true }; },
  parear: async d => {
    const ip = String(d.ip || '');
    if (!ipPrivado(ip)) throw new Erro('ip', 'IP inválido. Exemplo: 192.168.0.50');
    if (ip !== cfg.ip) { delete cfg.api; delete cfg.comandos; delete cfg.modelo; }
    cfg.ip = ip; cfg.pareado = false;
    await parear(String(d.pin || ''));
    return estado();
  },
};

http.createServer((req, res) => {
  const mandar = (st, tipo, corpo) => { res.writeHead(st, { 'Content-Type': tipo, 'Cache-Control': 'no-store' }); res.end(corpo); };
  const json = (st, o) => mandar(st, 'application/json; charset=utf-8', JSON.stringify(o));
  // So atende por IP ou localhost: impede que um site externo use o controle.
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  if (host !== 'localhost' && !ipPrivado(host)) return json(403, { erro: 'Endereço não permitido.' });
  if (req.method === 'GET') {
    if (req.url === '/') return mandar(200, 'text/html; charset=utf-8', PAGINA);
    if (req.url === '/icone.svg') return mandar(200, 'image/svg+xml', ICONE);
    if (req.url === '/manifesto.json') return mandar(200, 'application/manifest+json', MANIFESTO);
    return json(404, { erro: 'Não encontrado.' });
  }
  const nome = req.url.replace('/api/', '');
  if (req.method !== 'POST' || !Object.hasOwn(rotas, nome)) return json(404, { erro: 'Não encontrado.' });
  if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(415, { erro: 'Pedido inválido.' });
  let d = '';
  req.on('data', c => { d += c; if (d.length > 5000) req.destroy(); });
  req.on('end', async () => {
    try { json(200, await rotas[nome](JSON.parse(d || '{}'))); }
    catch (e) { json(e.tipo ? 502 : 500, { tipo: e.tipo || 'erro', erro: e.tipo ? e.message : 'Erro interno: ' + e.message }); }
  });
}).on('error', e => {
  console.log(e.code === 'EADDRINUSE' ? `A porta ${PORTA} já está em uso. Tente: PORTA=8090 node controle-tv.js` : e.message);
  process.exit(1);
}).listen(PORTA, '0.0.0.0', async () => {
  const ip = await ipLocal();
  console.log('Controle da TV rodando. Abra no navegador:');
  console.log(`  neste aparelho:  http://localhost:${PORTA}`);
  if (ip) console.log(`  no celular:      http://${ip}:${PORTA}`);
  if (process.env.ABRIR && process.platform === 'win32') {
    require('child_process').spawn('cmd', ['/c', 'start', '', `http://localhost:${PORTA}`], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
  }
});
