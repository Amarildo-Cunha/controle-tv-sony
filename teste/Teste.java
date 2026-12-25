package br.ztech.controletv;
public class Teste {
    public static void main(String[] a) throws Exception {
        Tv t = new Tv("MediaRemote:02-00-00-00-00-01");
        t.abridor = u -> new java.net.URL("http", "127.0.0.1", u.getPort(), u.getFile()).openConnection();
        try { t.parear("8.8.8.8", ""); throw new AssertionError(); } catch (Tv.Erro e) { ok(e.tipo.equals("ip")); }
        try { t.parear("10.0.2.2", ""); throw new AssertionError(); } catch (Tv.Erro e) { ok(e.tipo.equals("pin")); }
        try { t.enviar("Mute"); throw new AssertionError(); } catch (Tv.Erro e) { ok(e.tipo.equals("parear")); }
        t.parear("10.0.2.2", "1234");
        ok(t.pareado && t.modelo.equals("KDL-40HX755") && t.comandos.size() == 2);
        for (String c : new String[]{"VolumeUp", "VolumeDown", "Num0", "Hdmi1", "PowerOff"}) t.enviar(c);
        System.out.println("Protocolo OK");
    }
    static void ok(boolean b) { if (!b) throw new AssertionError(); }
}
