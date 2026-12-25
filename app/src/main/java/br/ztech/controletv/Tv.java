package br.ztech.controletv;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Protocolo CERS/IRCC das Bravia 2010-2012. Sem dependencia do Android, para poder testar no PC. */
class Tv {
    static class Erro extends Exception {
        final String tipo;
        Erro(String tipo, String msg) { super(msg); this.tipo = tipo; }
    }

    interface Abridor { URLConnection abrir(URL u) throws IOException; }

    private static final String SERVICO = "urn:schemas-sony-com:service:IRCC:1";
    private static final String NOME = "Controle Celular";

    final String id;
    volatile Abridor abridor = URL::openConnection;
    volatile String ip = "", pin = "", modelo = "", urlIrcc = "";
    volatile boolean pareado;
    volatile Map<String, String> comandos = new LinkedHashMap<>();
    private String urlRegistro, urlLista;
    private int modo;

    Tv(String id) { this.id = id; }

    // ---------- codigos padrao, para o que a TV nao informar ----------
    private static final Map<String, String> PADRAO = new LinkedHashMap<>();
    private static void cod(String nome, int cat, int disp, int fun) {
        byte[] b = ByteBuffer.allocate(13).putInt(cat).putInt(disp).putInt(fun).put((byte) 3).array();
        PADRAO.put(nome, Base64.getEncoder().encodeToString(b));
    }
    static {
        cod("PowerOff", 1, 1, 47); cod("VolumeUp", 1, 1, 18); cod("VolumeDown", 1, 1, 19); cod("Mute", 1, 1, 20);
        cod("ChannelUp", 1, 1, 16); cod("ChannelDown", 1, 1, 17); cod("Input", 1, 1, 37); cod("Display", 1, 1, 58);
        cod("Home", 1, 1, 96); cod("Confirm", 1, 1, 101); cod("Up", 1, 1, 116); cod("Down", 1, 1, 117);
        cod("Left", 1, 1, 52); cod("Right", 1, 1, 51); cod("Return", 2, 151, 35); cod("Options", 2, 151, 54);
        cod("Play", 2, 151, 26); cod("Pause", 2, 151, 25); cod("Stop", 2, 151, 24);
        cod("Red", 2, 151, 37); cod("Green", 2, 151, 38); cod("Yellow", 2, 151, 39); cod("Blue", 2, 151, 36);
        for (int n = 1; n <= 4; n++) cod("Hdmi" + n, 2, 26, 89 + n);
        cod("Dot", 2, 151, 29); cod("Enter", 1, 1, 11);
        for (int n = 0; n < 10; n++) cod("Num" + n, 1, 1, (n + 9) % 10);
    }

    private String codigoDe(String nome) {
        for (Map<String, String> t : java.util.Arrays.asList(comandos, PADRAO))
            for (Map.Entry<String, String> e : t.entrySet())
                if (e.getKey().equalsIgnoreCase(nome)) return e.getValue();
        return null;
    }

    // ---------- HTTP ----------
    String pedir(String url, String corpo, int tempo) throws Erro {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) abridor.abrir(new URL(url));
            c.setConnectTimeout(Math.min(tempo, 5000));
            c.setReadTimeout(tempo);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestProperty("Connection", "close");
            c.setRequestProperty("X-CERS-DEVICE-ID", id);
            c.setRequestProperty("X-CERS-DEVICE-INFO", NOME);
            if (!pin.isEmpty())
                c.setRequestProperty("Authorization", "Basic " + Base64.getEncoder().encodeToString((":" + pin).getBytes(StandardCharsets.UTF_8)));
            if (corpo != null) {
                byte[] b = corpo.getBytes(StandardCharsets.UTF_8);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(b.length);
                c.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
                c.setRequestProperty("SOAPACTION", "\"" + SERVICO + "#X_SendIRCC\"");
                c.getOutputStream().write(b);
            }
            int st = c.getResponseCode();
            if (st == 401) throw new Erro("pin", "Digite o PIN que aparece na TV.");
            if (st == 403) throw new Erro("parear", "A TV ainda não autorizou este controle. Faça o pareamento.");
            if (st >= 400) throw new Erro("tv", "A TV recusou o pedido (HTTP " + st + ").");
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0 && o.size() < 2_000_000; ) o.write(b, 0, n);
                return new String(o.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (IOException e) {
            throw new Erro("offline", "A TV não respondeu. Ela está ligada e no mesmo Wi-Fi?");
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ---------- XML simples ----------
    private static String desescapar(String s) {
        return s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
    }
    private static final Pattern ATRIB = Pattern.compile("([\\w:.-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')");
    private static Map<String, String> atributos(String tag) {
        Map<String, String> o = new LinkedHashMap<>();
        Matcher m = ATRIB.matcher(tag);
        while (m.find()) o.put(m.group(1), desescapar(m.group(2) != null ? m.group(2) : m.group(3)));
        return o;
    }
    static String texto(String xml, String nome) {
        Matcher m = Pattern.compile("<(?:\\w+:)?" + nome + "(?:\\s[^>]*)?>([^<]*)<").matcher(xml);
        return m.find() ? desescapar(m.group(1).trim()) : null;
    }
    /** Os enderecos vem da propria TV, mas so falamos com o IP dela. */
    private String naTv(String url, String base) {
        try {
            URL u = new URL(new URL(base), url);
            return new URL("http", ip, u.getPort(), u.getFile()).toString();
        } catch (IOException e) { return base; }
    }

    private void descobrir() {
        String raiz = "http://" + ip;
        urlRegistro = raiz + "/cers/api/register";
        urlLista = raiz + "/cers/api/getRemoteCommandList";
        urlIrcc = raiz + "/IRCC";
        modo = 1;
        String acoes = raiz + "/cers/ActionList.xml";
        for (String u : new String[]{raiz + ":50001/Ircc.xml", raiz + "/cers/Ircc.xml", raiz + ":52323/dmr.xml"}) {
            String x;
            try { x = pedir(u, null, 3000); } catch (Erro e) { continue; }
            String m = texto(x, "modelName");
            if (m != null) modelo = m;
            Matcher s = Pattern.compile("<(?:\\w+:)?service>([\\s\\S]*?)</(?:\\w+:)?service>").matcher(x);
            while (s.find()) {
                String c = texto(s.group(1), "controlURL");
                if (c != null && SERVICO.equals(texto(s.group(1), "serviceType"))) urlIrcc = naTv(c, u);
            }
            String l = texto(x, "X_CERS_ActionList_URL");
            if (l != null) { acoes = naTv(l, u); break; }
        }
        try {
            Matcher m = Pattern.compile("<(?:\\w+:)?action\\s[^>]*>").matcher(pedir(acoes, null, 3000));
            while (m.find()) {
                Map<String, String> t = atributos(m.group());
                String url = t.get("url"), nome = t.get("name");
                if (url == null) continue;
                if ("register".equals(nome)) {
                    urlRegistro = naTv(url, acoes);
                    try { modo = Integer.parseInt(t.get("mode")); } catch (NumberFormatException e) { modo = 1; }
                }
                if ("getRemoteCommandList".equals(nome)) urlLista = naTv(url, acoes);
            }
        } catch (Erro e) { /* ficam os enderecos padrao */ }
    }

    void parear(String novoIp, String novoPin) throws Erro {
        if (!ipPrivado(novoIp)) throw new Erro("ip", "IP inválido. Exemplo: 192.168.0.50");
        if (!novoIp.equals(ip)) { comandos = new LinkedHashMap<>(); modelo = ""; }
        ip = novoIp; pareado = false; pin = "";
        descobrir();
        pin = novoPin;
        String q;
        try {
            q = "name=" + URLEncoder.encode(NOME, "UTF-8") + "&registrationType=initial&deviceId=" + URLEncoder.encode(id, "UTF-8")
                + (modo >= 3 ? "&wolSupport=true" : "");
        } catch (IOException e) { throw new Erro("erro", e.getMessage()); }
        try {
            // A TV pode segurar a resposta ate alguem confirmar na tela.
            pedir(urlRegistro + (urlRegistro.contains("?") ? "&" : "?") + q, null, 60000);
        } catch (Erro e) {
            if (e.tipo.equals("pin") && !novoPin.isEmpty()) throw new Erro("pin", "PIN não aceito. Confira o número na TV.");
            if (e.tipo.equals("parear")) throw new Erro("parear", "A TV recusou. Abra na TV: Configurações > Rede > Configuração de Rede Doméstica > dispositivo remoto/registro, e tente de novo.");
            throw e;
        }
        try {
            Map<String, String> n = new LinkedHashMap<>();
            Matcher m = Pattern.compile("<(?:\\w+:)?command\\s[^>]*>").matcher(pedir(urlLista, null, 5000));
            while (m.find()) {
                Map<String, String> t = atributos(m.group());
                String v = t.get("value"), tipo = t.get("type");
                if (t.get("name") != null && v != null && v.matches("[A-Za-z0-9+/]+=*") && (tipo == null || tipo.equalsIgnoreCase("ircc")))
                    n.put(t.get("name"), v);
            }
            if (!n.isEmpty()) comandos = n;
        } catch (Erro e) {
            if (e.tipo.equals("parear") || e.tipo.equals("pin")) throw e;
        }
        pareado = true;
    }

    void enviar(String nome) throws Erro {
        if (ip.isEmpty()) throw new Erro("ip", "Informe o IP da TV primeiro.");
        String cod = codigoDe(nome);
        if (cod == null) throw new Erro("tv", "Comando desconhecido: " + nome);
        String r = pedir(urlIrcc.isEmpty() ? "http://" + ip + "/IRCC" : urlIrcc,
            "<?xml version=\"1.0\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body>"
            + "<u:X_SendIRCC xmlns:u=\"" + SERVICO + "\"><IRCCCode>" + cod + "</IRCCCode></u:X_SendIRCC></s:Body></s:Envelope>", 5000);
        if (r.contains("UPnPError")) throw new Erro("tv", "A TV não aceitou esse botão agora.");
    }

    static boolean ipPrivado(String ip) {
        if (!ip.matches("(\\d{1,3})(\\.\\d{1,3}){3}")) return false;
        String[] p = ip.split("\\.");
        int[] n = new int[4];
        for (int i = 0; i < 4; i++) if ((n[i] = Integer.parseInt(p[i])) > 255) return false;
        return n[0] == 10 || (n[0] == 192 && n[1] == 168) || (n[0] == 172 && n[1] >= 16 && n[1] <= 31);
    }
}
