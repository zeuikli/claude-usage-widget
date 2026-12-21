window.capAll = async (prefix) => {
  await document.fonts.ready;
  const out = [];
  for (const cell of document.querySelectorAll(".cell")) {
    const el = cell.querySelector(".widget"), fam = cell.querySelector(".cap").textContent.split(" · ")[1], r = el.getBoundingClientRect(), S = 2;
    const clone = el.cloneNode(true);
    const walk = (a, b) => { const cs = getComputedStyle(a); let t = ""; for (const p of cs) t += p + ":" + cs.getPropertyValue(p) + ";"; b.setAttribute("style", t); for (let k = 0; k < a.children.length; k++) walk(a.children[k], b.children[k]); };
    walk(el, clone); clone.style.margin = "0"; clone.style.position = "static";
    const w = Math.ceil(r.width), h = Math.ceil(r.height), xml = new XMLSerializer().serializeToString(clone);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * S}" height="${h * S}"><foreignObject width="${w}" height="${h}" transform="scale(${S})"><div xmlns="http://www.w3.org/1999/xhtml">${xml}</div></foreignObject></svg>`;
    const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); await img.decode();
    const c = document.createElement("canvas"); c.width = w * S; c.height = h * S; c.getContext("2d").drawImage(img, 0, 0);
    const name = prefix + "-" + fam.replace("accessory", "").toLowerCase() + ".png";
    await fetch("http://127.0.0.1:8793/save/" + encodeURIComponent(name), { method: "POST", body: c.toDataURL("image/png") });
    out.push(name);
  }
  return out.join(",");
};
