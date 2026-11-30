import sys
s=open(sys.argv[1],newline='').read()
def crlf(x): return x.replace('\n','\r\n')
def rep(old,new,label):
    global s
    assert s.count(old)==1,(label,s.count(old)); s=s.replace(old,new)
rep('const ROTATE_STEP = 15; // degrees per click of the rotate buttons','const ROTATE_STEP = 45; // degrees per click of the rotate button','step')
a=s.index('  // Rotate and flip buttons (only for tokens that have a picture)')
b=s.index('  const showInfo = (t: Token)')
s=s[:a]+crlf('''  // Rotate (45 degrees at a time), the degree number (click it to turn back to 0) and flip: only for tokens that have a picture
  const lookButtons = (t: Token) =>
    t.image ? (
      <>
        <button onClick={() => look(t, { rot: (t.rot ?? 0) + ROTATE_STEP })} title="Rotate 45° clockwise">↻</button>
        <button
          onClick={() => look(t, { rot: 0 })} title="Click to turn the picture back to 0°"
          style={{ fontSize: 12, minWidth: 40 }}
        >
          {t.rot ?? 0}°
        </button>
        <button onClick={() => look(t, { flip: !t.flip })}>Flip</button>
      </>
    ) : null;
  const lookControls = (t: Token) => (t.image ? <div style={{ ...row, marginTop: 6 }}>{lookButtons(t)}</div> : null);

''')+s[b:]
# the compact block in the token card
start=s.index(crlf('                      <div style={{ ...row, marginTop: 6 }}>\n                        <label style={{ fontSize: 13 }}>\n                          <input\n                            type="checkbox" checked={!!t.hidden}'))
endmark='                      {lookControls(t)}'
end=s.index(endmark,start)+len(endmark)
new=crlf('''                      <div style={{ ...row, marginTop: 6, gap: 8 }}>
                        <label style={{ fontSize: 13 }} title="Hidden from players">
                          <input
                            type="checkbox" checked={!!t.hidden}
                            onChange={(e) => update(t.id, { hidden: e.target.checked })}
                          />{" "}
                          Hidden
                        </label>
                        <span style={{ fontSize: 13 }}>Layer</span>
                        <button onClick={() => socket.emit("reorder", { id: t.id, op: "down" })} title="One step down">▼</button>
                        <button onClick={() => socket.emit("reorder", { id: t.id, op: "up" })} title="One step up">▲</button>
                      </div>
                      <div style={{ ...row, marginTop: 6, gap: 6 }}>
                        <button
                          disabled={!!busy}
                          onClick={() => {
                            tokenUploadId.current = t.id;
                            tokenFileRef.current?.click();
                          }}
                        >
                          <img src="/add-image.png" alt={t.image ? "Change image" : "Add image"} title={t.image ? "Change image" : "Add image"} width={22} height={22} />
                        </button>
                        {t.image && <button onClick={() => socket.emit("clearTokenImage", t.id)} title="Remove image" aria-label="Remove image"><img src="/remove-image.png" alt="" width={22} height={22} /></button>}
                        {lookButtons(t)}
                      </div>''')
removed=s[start:end]
s=s[:start]+new+s[end:]
open(sys.argv[2],'w',newline='').write(s)
print("removed chars",len(removed))
