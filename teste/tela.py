"""Usa o app no emulador, contra a TV simulada: parear, volume e desligar com dois toques."""
import base64, re, subprocess, time
def adb(*a): return subprocess.run(['adb', *a], check=True, capture_output=True).stdout
def tela():
    for _ in range(8):
        try:
            adb('shell', 'uiautomator', 'dump', '/sdcard/t.xml'); return adb('shell', 'cat', '/sdcard/t.xml').decode()
        except subprocess.CalledProcessError: time.sleep(2)
    raise SystemExit('sem leitura da tela')
def achar(txt):
    for _ in range(15):
        for no in re.findall(r'<node [^>]*>', tela()):
            if f'text="{txt}"' in no or f'content-desc="{txt}"' in no:
                x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', no).groups())
                if x2 > x1 and y2 > y1: return (x1 + x2) // 2, (y1 + y2) // 2
        time.sleep(2)
    foto('falha'); print(tela()); print(adb('logcat', '-d', '-b', 'crash').decode()); raise SystemExit('nao achei: ' + txt)
def tocar(txt): x, y = achar(txt); adb('shell', 'input', 'tap', str(x), str(y)); time.sleep(1)
def foto(n):
    b = adb('exec-out', 'screencap', '-p')
    open(f'tela-{n}.png', 'wb').write(b)
    print(f'FOTO {n}', base64.b64encode(b).decode(), flush=True)
def recebidos(): return re.findall(r'IRCC (\S+)', open('tv.log').read())

adb('shell', 'am', 'start', '-W', '-n', 'br.ztech.controletv/.MainActivity'); time.sleep(6)
achar('Parear'); foto('1-inicio')
no = [n for n in re.findall(r'<node [^>]*>', tela()) if 'class="android.widget.EditText"' in n][0]
x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', no).groups())
adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2)); time.sleep(1)
adb('shell', 'input', 'text', '10.0.2.2'); time.sleep(1)
assert 'text="10.0.2.2"' in tela(), 'IP nao foi digitado'
tocar('Parear'); time.sleep(4); achar('KDL-40HX755'); foto('2-pareado')
tocar('Aumentar volume'); tocar('Diminuir volume')
r = recebidos(); assert 'AAAAAQAAAAEAAAASAw==' in r and 'AAAAAQAAAAEAAAATAw==' in r, r
off = 'AAAAAQAAAAEAAAAvAw=='
x, y = achar('Desligar')
adb('shell', 'input', 'tap', str(x), str(y)); time.sleep(1); assert off not in recebidos()
adb('shell', 'input', 'tap', str(x), str(y)); time.sleep(2); assert off in recebidos()
adb('shell', 'am', 'force-stop', 'br.ztech.controletv')
adb('shell', 'am', 'start', '-W', '-n', 'br.ztech.controletv/.MainActivity'); time.sleep(4)
achar('KDL-40HX755'); foto('3-reaberto')
print('App OK')
