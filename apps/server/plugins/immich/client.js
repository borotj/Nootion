// "immich" plugin, browser side: a block that shows photos of an Immich library, and the picker to choose them.

const TEXTS = {
  en: {
    title: "Immich photos",
    choose: "Choose photos in Immich",
    change: "Change photos",
    caption: "Caption",
    keyIntro: "Paste your Immich API key (Account settings › API keys), with the permissions asset.read, asset.view and album.read only.",
    key: "API key",
    connect: "Connect",
    disconnect: "Disconnect",
    notConfigured: "The administrator hasn't set the Immich address yet, in Administration › Plugins.",
    allPhotos: "All photos",
    until: "Until",
    more: "Load more",
    empty: "No photo.",
    loading: "Loading…",
    insert: "Insert",
    cancel: "Cancel",
    unavailable: "Photo unavailable",
    signedIn: "Immich photos are only shown to signed-in people.",
    photos: "{n} photos",
  },
  fr: {
    title: "Photos Immich",
    choose: "Choisir des photos dans Immich",
    change: "Changer les photos",
    caption: "Légende",
    keyIntro: "Collez votre clé d'API Immich (Paramètres du compte › Clés d'API), avec les seules permissions asset.read, asset.view et album.read.",
    key: "Clé d'API",
    connect: "Connecter",
    disconnect: "Se déconnecter",
    notConfigured: "L'administrateur n'a pas encore indiqué l'adresse d'Immich, dans Administration › Plugins.",
    allPhotos: "Toutes les photos",
    until: "Jusqu'au",
    more: "Afficher plus",
    empty: "Aucune photo.",
    loading: "Chargement…",
    insert: "Insérer",
    cancel: "Annuler",
    unavailable: "Photo indisponible",
    signedIn: "Les photos Immich ne sont montrées qu'aux personnes connectées.",
    photos: "{n} photos",
  },
};

const CSS = `
.im-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 6px; max-height: 50vh; overflow-y: auto; }
.im-pick { position: relative; aspect-ratio: 1; padding: 0; border: 2px solid transparent; border-radius: 6px; overflow: hidden; background: rgba(128,128,128,.12); cursor: pointer; }
.im-pick[aria-pressed="true"] { border-color: #3b82f6; }
.im-pick img { width: 100%; height: 100%; object-fit: cover; }
.im-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; font-size: 13px; }
.im-input { box-sizing: border-box; border: 1px solid rgba(128,128,128,.4); border-radius: 6px; padding: 6px 10px; font-size: 14px; background: transparent; color: inherit; max-width: 100%; }
.im-photos { display: grid; gap: 6px; grid-template-columns: repeat(auto-fill, minmax(min(220px, 45%), 1fr)); }
.im-photos.im-one { grid-template-columns: 1fr; }
.im-photos img { display: block; width: 100%; height: 100%; object-fit: cover; border-radius: 6px; aspect-ratio: 4 / 3; }
.im-photos.im-one img { height: auto; max-height: 70vh; object-fit: contain; aspect-ratio: auto; }
.im-missing { display: flex; align-items: center; justify-content: center; min-height: 96px; border: 1px dashed rgba(128,128,128,.45); border-radius: 6px; font-size: 13px; opacity: .7; }
.im-choose { width: 100%; border: 1px dashed rgba(128,128,128,.45); border-radius: 8px; padding: 10px 12px; background: none; color: inherit; cursor: pointer; font-size: 14px; text-align: left; }
.im-error { color: #dc2626; font-size: 13px; margin-top: 8px; }
`;

const srcOf = (p, size) => `/api/plugins/immich/photo/${encodeURIComponent(p.by)}/${encodeURIComponent(p.id)}/${encodeURIComponent(p.sig)}?size=${size}`;

export function activate(nootion) {
  const { React } = nootion;
  const { useEffect, useRef, useState } = React;
  const h = React.createElement;
  const { Modal, Button, showDialog } = nootion.ui;
  const T = TEXTS[nootion.locale] ?? TEXTS.en;
  const message = (e) => (e instanceof Error ? e.message : String(e));

  if (!document.getElementById("nootion-immich-css")) {
    const style = document.createElement("style");
    style.id = "nootion-immich-css";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function Connect({ onConnected }) {
    const [key, setKey] = useState("");
    const [error, setError] = useState(null);
    async function submit(e) {
      e.preventDefault();
      e.stopPropagation();
      setError(null);
      try {
        await nootion.api("/key", { method: "POST", body: { key } });
        onConnected();
      } catch (err) {
        setError(message(err));
      }
    }
    return h(
      "form",
      { onSubmit: submit },
      h("p", { style: { fontSize: 14, marginBottom: 10 } }, T.keyIntro),
      h(
        "div",
        { className: "im-bar" },
        h("input", { className: "im-input", type: "password", autoComplete: "off", "aria-label": T.key, placeholder: T.key, value: key, onChange: (e) => setKey(e.target.value) }),
        h(Button, { type: "submit", disabled: !key }, T.connect),
      ),
      error && h("div", { className: "im-error" }, error),
    );
  }

  function Picker({ close }) {
    const [status, setStatus] = useState(null);
    const [albums, setAlbums] = useState([]);
    const [album, setAlbum] = useState("");
    const [before, setBefore] = useState("");
    const [page, setPage] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [list, setList] = useState({ photos: [], nextPage: null, loading: true });
    const [selected, setSelected] = useState([]);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);

    const loadStatus = () =>
      nootion
        .api("/status")
        .then(setStatus)
        .catch((e) => setError(message(e)));
    useEffect(() => void loadStatus(), []);
    useEffect(() => {
      if (status?.connected)
        nootion
          .api("/albums")
          .then((r) => setAlbums(r.albums))
          .catch((e) => setError(message(e)));
    }, [status?.connected]);

    useEffect(() => {
      if (!status?.connected) return;
      let stale = false;
      setError(null);
      setList((l) => ({ photos: page === 1 ? [] : l.photos, nextPage: page === 1 ? null : l.nextPage, loading: true }));
      nootion
        .api(`/photos?page=${page}&album=${encodeURIComponent(album)}&before=${encodeURIComponent(before)}`)
        // A page read again replaces itself rather than showing twice.
        .then((r) => !stale && setList((l) => ({ photos: [...l.photos.filter((p) => !r.photos.some((n) => n.id === p.id)), ...r.photos], nextPage: r.nextPage, loading: false })))
        .catch((e) => !stale && (setError(message(e)), setList((l) => ({ ...l, loading: false }))));
      return () => (stale = true);
    }, [status?.connected, album, before, page, attempt]);

    // One block takes 60 photos at most (what the server signs at once).
    const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < 60 ? [...s, id] : s));
    const filter = (set) => (e) => (set(e.target.value), setPage(1));

    async function insert() {
      setBusy(true);
      try {
        close((await nootion.api("/pick", { method: "POST", body: { ids: selected } })).photos);
      } catch (e) {
        setError(message(e));
        setBusy(false);
      }
    }

    async function disconnect() {
      await nootion.api("/key", { method: "DELETE" }).catch(() => null);
      setSelected([]);
      setAlbums([]);
      setAlbum("");
      setBefore("");
      setPage(1);
      setList({ photos: [], nextPage: null, loading: true });
      setStatus(null);
      loadStatus();
    }

    let body;
    if (!status) body = h("p", null, error ?? T.loading);
    else if (!status.configured) body = h("p", { style: { fontSize: 14 } }, T.notConfigured);
    else if (!status.connected) body = h(Connect, { onConnected: loadStatus });
    else
      body = h(
        "div",
        null,
        h(
          "div",
          { className: "im-bar" },
          h(
            "select",
            { className: "im-input", value: album, onChange: filter(setAlbum), "aria-label": "Album" },
            h("option", { value: "" }, T.allPhotos),
            ...albums.map((a) => h("option", { key: a.id, value: a.id }, `${a.name} (${a.count})`)),
          ),
          h("label", null, T.until, " ", h("input", { className: "im-input", type: "date", value: before, onChange: filter(setBefore) })),
        ),
        h(
          "div",
          { className: "im-grid" },
          ...list.photos.map((p) =>
            h(
              "button",
              { key: p.id, type: "button", className: "im-pick", "aria-pressed": selected.includes(p.id), title: p.name, onClick: () => toggle(p.id) },
              h("img", { src: `/api/plugins/immich/thumb/${p.id}`, loading: "lazy", alt: p.name }),
            ),
          ),
        ),
        list.loading ? h("p", null, T.loading) : list.photos.length === 0 && !error && h("p", null, T.empty),
        list.nextPage && h(Button, { type: "button", variant: "ghost", onClick: () => (page === list.nextPage ? setAttempt(attempt + 1) : setPage(list.nextPage)) }, T.more),
        error && h("div", { className: "im-error" }, error),
      );

    return h(
      Modal,
      { title: T.title, onClose: () => close(), wide: true },
      body,
      h(
        "div",
        { style: { display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: 8, marginTop: 14 } },
        status?.connected && h(Button, { type: "button", variant: "ghost", onClick: disconnect }, T.disconnect),
        h(Button, { type: "button", variant: "ghost", onClick: () => close() }, T.cancel),
        status?.connected &&
          h(Button, { type: "button", disabled: busy || selected.length === 0, onClick: insert }, selected.length > 1 ? `${T.insert} (${selected.length})` : T.insert),
      ),
    );
  }

  function Photo({ photo, missing }) {
    const [broken, setBroken] = useState(false);
    if (broken) return h("div", { className: "im-missing" }, missing);
    return h(
      "a",
      { href: srcOf(photo, "preview"), target: "_blank", rel: "noopener" },
      h("img", { src: srcOf(photo, "preview"), alt: photo.name, loading: "lazy", onError: () => setBroken(true) }),
    );
  }

  function Photos({ data, setData, editable, pageId }) {
    const photos = Array.isArray(data.photos) ? data.photos : [];
    // No page id: a public page, where the relay refuses visitors, or a version in the page history.
    const missing = pageId ? T.unavailable : T.signedIn;
    // The picker stays open a while: a caption typed meanwhile by someone else is kept.
    const latest = useRef(data);
    latest.current = data;

    const choose = async () => {
      const picked = await showDialog((close) => h(Picker, { close }));
      if (!picked?.length) return;
      save(picked, latest.current.caption ?? "");
    };
    // "url" and "title" are what the Markdown export keeps of a plugin block.
    const save = (list, caption) =>
      setData({
        photos: list,
        caption,
        url: window.location.origin + srcOf(list[0], "preview"),
        title: caption || (list.length > 1 ? T.photos.replace("{n}", list.length) : list[0].name),
      });

    if (!photos.length) return editable ? h("button", { type: "button", className: "im-choose", onClick: choose }, "🖼️ ", T.choose) : null;
    return h(
      "figure",
      { style: { margin: 0 } },
      h("div", { className: `im-photos${photos.length === 1 ? " im-one" : ""}` }, ...photos.map((p) => h(Photo, { key: p.sig, photo: p, missing }))),
      editable
        ? h("input", {
            className: "im-input",
            style: { width: "100%", border: 0, textAlign: "center" },
            placeholder: T.caption,
            "aria-label": T.caption,
            value: data.caption ?? "",
            onChange: (e) => save(photos, e.target.value),
          })
        : data.caption && h("figcaption", { style: { textAlign: "center", fontSize: 14, opacity: 0.7 } }, data.caption),
      editable && h(Button, { type: "button", variant: "ghost", className: "nootion-hover-only", onClick: choose }, T.change),
    );
  }

  nootion.registerBlock("photos", Photos);
}
