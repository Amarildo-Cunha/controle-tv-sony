package br.ztech.controletv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public class MainActivity extends Activity {
    private SharedPreferences prefs;
    private Tv tv;
    private WebView web;
    // Teclas em ordem numa fila; procurar e parear, que demoram, em outra.
    private final ExecutorService teclas = Executors.newSingleThreadExecutor();
    private final ExecutorService demorados = Executors.newSingleThreadExecutor();

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("tv", MODE_PRIVATE);
        carregar();
        web = new WebView(this);
        web.setBackgroundColor(0xFF15181D);
        web.getSettings().setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
        });
        web.addJavascriptInterface(new Ponte(), "Ponte");
        setContentView(web);
        web.loadUrl("file:///android_asset/controle.html");
    }

    @Override
    protected void onDestroy() {
        teclas.shutdownNow();
        demorados.shutdownNow();
        web.destroy();
        super.onDestroy();
    }

    private void carregar() {
        String id = prefs.getString("id", null);
        if (id == null) {
            byte[] r = new byte[6];
            new SecureRandom().nextBytes(r);
            r[0] = (byte) ((r[0] & 0xfc) | 2);
            StringBuilder s = new StringBuilder("MediaRemote:");
            for (int i = 0; i < 6; i++) s.append(i > 0 ? "-" : "").append(String.format("%02x", r[i]));
            id = s.toString();
            prefs.edit().putString("id", id).apply();
        }
        tv = new Tv(id);
        tv.ip = prefs.getString("ip", "");
        tv.pin = prefs.getString("pin", "");
        tv.modelo = prefs.getString("modelo", "");
        tv.urlIrcc = prefs.getString("ircc", "");
        tv.pareado = prefs.getBoolean("pareado", false);
        try {
            JSONObject c = new JSONObject(prefs.getString("comandos", "{}"));
            Map<String, String> m = new LinkedHashMap<>();
            for (Iterator<String> i = c.keys(); i.hasNext(); ) { String k = i.next(); m.put(k, c.getString(k)); }
            tv.comandos = m;
        } catch (JSONException e) { /* usa os codigos padrao */ }
    }

    private void salvar() {
        prefs.edit().putString("ip", tv.ip).putString("pin", tv.pin).putString("modelo", tv.modelo)
            .putString("ircc", tv.urlIrcc).putBoolean("pareado", tv.pareado)
            .putString("comandos", new JSONObject(tv.comandos).toString()).apply();
    }

    private JSONObject estado() throws JSONException {
        return new JSONObject().put("ip", tv.ip).put("modelo", tv.modelo).put("pareado", tv.pareado)
            .put("comandos", new JSONArray(tv.comandos.keySet()));
    }

    /** Rede Wi-Fi (ou cabo), mesmo que o Android prefira os dados moveis para a internet. */
    @SuppressWarnings("deprecation")
    private Network wifi() {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities c = cm.getNetworkCapabilities(n);
            if (c != null && !c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                && (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return n;
        }
        return null;
    }

    private Network prepararRede() {
        Network n = wifi();
        tv.abridor = n != null ? n::openConnection : java.net.URL::openConnection;
        return n;
    }

    private JSONObject procurar() throws Tv.Erro, JSONException {
        Network rede = prepararRede();
        String meu = null;
        if (rede != null) {
            LinkProperties lp = getSystemService(ConnectivityManager.class).getLinkProperties(rede);
            if (lp != null) for (LinkAddress a : lp.getLinkAddresses())
                if (a.getAddress() instanceof Inet4Address && Tv.ipPrivado(a.getAddress().getHostAddress())) meu = a.getAddress().getHostAddress();
        }
        if (meu == null) throw new Tv.Erro("ip", "O celular não está no Wi-Fi. Conecte na mesma rede da TV.");
        String base = meu.substring(0, meu.lastIndexOf('.') + 1);
        ExecutorService ex = Executors.newFixedThreadPool(48);
        List<Future<JSONObject>> fs = new ArrayList<>();
        for (int i = 1; i < 255; i++) {
            String ip = base + i;
            if (!ip.equals(meu)) fs.add(ex.submit(() -> olhar(rede, ip)));
        }
        JSONArray l = new JSONArray();
        for (Future<JSONObject> f : fs) {
            try { JSONObject o = f.get(); if (o != null) l.put(o); }
            catch (Exception e) { /* esse endereco nao e uma TV */ }
        }
        ex.shutdownNow();
        return new JSONObject().put("tvs", l);
    }

    private JSONObject olhar(Network rede, String ip) throws JSONException {
        try (Socket s = new Socket()) {
            rede.bindSocket(s);
            s.connect(new InetSocketAddress(ip, 52323), 1200);
        } catch (IOException e) { return null; }
        String nome = null;
        try {
            String x = tv.pedir("http://" + ip + ":52323/dmr.xml", null, 3000);
            if (!x.toLowerCase().contains("sony")) return null;
            nome = Tv.texto(x, "modelName");
        } catch (Tv.Erro e) { /* porta da Bravia aberta: continua como candidata */ }
        return new JSONObject().put("ip", ip).put("nome", nome == null ? "Sony" : nome);
    }

    private class Ponte {
        @JavascriptInterface
        public void pedir(int n, String rota, String dados) {
            (rota.equals("tecla") || rota.equals("estado") ? teclas : demorados).execute(() -> {
                boolean ok = true;
                JSONObject r = new JSONObject();
                try {
                    try {
                        JSONObject d = new JSONObject(dados);
                        switch (rota) {
                            case "estado": r = estado(); break;
                            case "procurar": r = procurar(); break;
                            case "tecla": prepararRede(); tv.enviar(d.optString("c")); break;
                            case "parear":
                                prepararRede();
                                try { tv.parear(d.optString("ip"), d.optString("pin")); } finally { salvar(); }
                                r = estado();
                                break;
                            default: throw new Tv.Erro("erro", "Pedido desconhecido.");
                        }
                    } catch (Tv.Erro e) {
                        ok = false;
                        r = new JSONObject().put("tipo", e.tipo).put("erro", e.getMessage());
                    } catch (RuntimeException e) {
                        ok = false;
                        r = new JSONObject().put("tipo", "erro").put("erro", "Erro interno: " + e);
                    }
                } catch (JSONException e) { ok = false; }
                String js = "resposta(" + n + "," + ok + "," + r + ")";
                runOnUiThread(() -> { if (!isDestroyed()) web.evaluateJavascript(js, null); });
            });
        }
    }
}
