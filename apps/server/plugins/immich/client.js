// "immich" plugin, browser side: a block that shows photos of an Immich library, and the picker to choose them.

const TEXTS = {
  en: {
    title: "Immich photos",
    choose: "Choose photos in Immich",
    retry: "Try again",
    change: "Change photos",
    wholeAlbum: "Whole album",
    everything: "All my photos",
    exposes: "Everyone who sees this page will see all of them, future ones included.",
    caption: "Caption",
    keyIntro: "Paste your Immich API key (Account settings › API keys), with the permissions asset.read, asset.view and album.read only.",
    key: "API key",
    connect: "Connect",
    disconnect: "Disconnect",
    notConfigured: "The administrator hasn't set the Immich address yet, in Administration › Plugins.",
    allPhotos: "All photos",
    until: "Until",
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
    retry: "Réessayer",
    change: "Changer les photos",
    wholeAlbum: "Tout l'album",
    everything: "Toutes mes photos",
    exposes: "Toute personne qui voit cette page les verra toutes, futures comprises.",
    caption: "Légende",
    keyIntro: "Collez votre clé d'API Immich (Paramètres du compte › Clés d'API), avec les seules permissions asset.read, asset.view et album.read.",
    key: "Clé d'API",
    connect: "Connecter",
    disconnect: "Se déconnecter",
    notConfigured: "L'administrateur n'a pas encore indiqué l'adresse d'Immich, dans Administration › Plugins.",
    allPhotos: "Toutes les photos",
    until: "Jusqu'au",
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
.im-scroll { max-height: 50vh; overflow-y: auto; }
.im-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 6px; }
.im-pick { position: relative; display: block; padding: 0; border: 2px solid transparent; border-radius: 6px; overflow: hidden; background: rgba(128,128,128,.12); cursor: pointer; }
.im-pick[aria-pressed="true"] { border-color: #3b82f6; }
.im-pick[aria-pressed="true"]::after { content: "✓"; position: absolute; top: 4px; right: 4px; width: 20px; height: 20px; border-radius: 50%; background: #3b82f6; color: #fff; font-size: 13px; line-height: 20px; text-align: center; }
.im-pick img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; }
.im-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; font-size: 13px; }
.im-input { box-sizing: border-box; border: 1px solid rgba(128,128,128,.4); border-radius: 6px; padding: 6px 10px; font-size: 14px; background: transparent; color: inherit; max-width: 100%; }
.im-set { max-height: 70vh; overflow-y: auto; }
.im-more { height: 1px; }
.im-note { font-size: 12px; opacity: .65; margin-top: 8px; }
.im-photos { display: grid; gap: 6px; grid-template-columns: repeat(auto-fill, minmax(min(220px, 45%), 1fr)); }
.im-photos.im-one { grid-template-columns: 1fr; }
.im-photos img { display: block; width: 100%; height: 100%; object-fit: cover; border-radius: 6px; aspect-ratio: 4 / 3; }
.im-photos.im-one img { height: auto; max-height: 70vh; object-fit: contain; aspect-ratio: auto; }
.im-missing { display: flex; align-items: center; justify-content: center; min-height: 96px; border: 1px dashed rgba(128,128,128,.45); border-radius: 6px; font-size: 13px; opacity: .7; }
.im-choose { width: 100%; border: 1px dashed rgba(128,128,128,.45); border-radius: 8px; padding: 10px 12px; background: none; color: inherit; cursor: pointer; font-size: 14px; text-align: left; }
.im-error { color: #dc2626; font-size: 13px; margin-top: 8px; }
`;

// A photo of a whole album or library ("page") is opened through its page; a picked one by its own signature.
const srcOf = (p, size) =>
  `/api/plugins/immich/${p.page ? "shared" : "photo"}/${[p.by, p.page, p.id, p.sig].filter(Boolean).map(encodeURIComponent).join("/")}?size=${size}`;
const setUrl = (set, page) => `/set/${[set.by, set.page, set.id, set.sig].map(encodeURIComponent).join("/")}?page=${page}`;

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

  /** Calls `onShow` each time the end of a list scrolls into sight. */
  function More({ onShow }) {
    const ref = useRef(null);
    const call = useRef(onShow);
    call.current = onShow;
    useEffect(() => {
      const seen = new IntersectionObserver((entries) => entries[0].isIntersecting && call.current(), { rootMargin: "200px" });
      seen.observe(ref.current);
      return () => seen.disconnect();
    }, []);
    return h("div", { ref, className: "im-more" });
  }

  function Picker({ pageId, close }) {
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

    const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    const filter = (set) => (e) => (set(e.target.value), setPage(1));

    async function insert() {
      setBusy(true);
      try {
        close(await nootion.api("/pick", { method: "POST", body: { ids: selected } }));
      } catch (e) {
        setError(message(e));
        setBusy(false);
      }
    }

    /** The whole album chosen above, or the whole library, with its newest photo for the Markdown export. */
    async function insertSet() {
      setBusy(true);
      try {
        const { set } = await nootion.api("/pick-set", { method: "POST", body: { pageId, album } });
        const { photos } = await nootion.api(setUrl(set, 1));
        close({ set, cover: photos[0], name: albums.find((a) => a.id === album)?.name ?? T.everything });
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
          { className: "im-scroll" },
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
          // After a failure, only on demand: the end being in sight would ask again without stopping.
          list.nextPage && !list.loading && !error && h(More, { key: `${list.nextPage}-${attempt}`, onShow: () => (page === list.nextPage ? setAttempt(attempt + 1) : setPage(list.nextPage)) }),
        ),
        list.loading ? h("p", null, T.loading) : list.photos.length === 0 && !error && h("p", null, T.empty),
        // A date narrows what is shown, not what a whole album holds: not offered together.
        !before &&
          h(
            "div",
            { className: "im-note" },
            h(Button, { type: "button", variant: "ghost", disabled: busy, onClick: insertSet }, album ? T.wholeAlbum : T.everything),
            " ",
            T.exposes,
          ),
        error &&
          h(
            "div",
            { className: "im-error" },
            error,
            " ",
            h(Button, { type: "button", variant: "ghost", onClick: () => setAttempt(attempt + 1) }, T.retry),
          ),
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

  /** A whole album or library, read as it is scrolled: what is added to it in Immich shows too. */
  function SetGrid({ set, missing }) {
    const [list, setList] = useState({ photos: [], nextPage: 1, loading: false, failed: false });
    const busy = useRef(false);
    const load = async () => {
      if (busy.current || !list.nextPage) return;
      busy.current = true;
      try {
        const r = await nootion.api(setUrl(set, list.nextPage));
        setList((l) => ({ photos: [...l.photos, ...r.photos.filter((p) => !l.photos.some((o) => o.id === p.id))], nextPage: r.nextPage, failed: false }));
      } catch {
        setList((l) => ({ ...l, failed: true }));
      }
      busy.current = false;
    };
    return h(
      "div",
      { className: "im-set" },
      h("div", { className: "im-photos" }, ...list.photos.map((p) => h(Photo, { key: p.id, photo: p, missing }))),
      list.failed &&
        h(
          "div",
          { className: "im-missing" },
          missing,
          " ",
          h(Button, { type: "button", variant: "ghost", onClick: () => setList((l) => ({ ...l, failed: false })) }, T.retry),
        ),
      list.nextPage && !list.failed && h(More, { key: list.nextPage, onShow: load }),
    );
  }

  function Photos({ data, setData, editable, pageId }) {
    const photos = Array.isArray(data.photos) ? data.photos : [];
    const set = data.set ?? null;
    // No page id: a public page, where the relay refuses visitors, or a version in the page history.
    const missing = pageId ? T.unavailable : T.signedIn;
    // The picker stays open a while: a caption typed meanwhile by someone else is kept.
    const latest = useRef(data);
    latest.current = data;

    const choose = async () => {
      const picked = await showDialog((close) => h(Picker, { pageId, close }));
      const caption = latest.current.caption ?? "";
      if (picked?.set) save({ set: picked.set, name: picked.name, cover: picked.cover }, caption);
      else if (picked?.photos?.length) save({ photos: picked.photos }, caption);
    };
    // "url" and "title" are what the Markdown export keeps of a plugin block.
    const save = (content, caption) => {
      const first = content.cover ?? content.photos?.[0];
      const name = content.name ?? (content.photos.length > 1 ? T.photos.replace("{n}", content.photos.length) : first.name);
      setData({ ...content, caption, url: first ? window.location.origin + srcOf(first, "preview") : undefined, title: caption || name });
    };
    // Just inserted from the menu: the picker opens at once.
    useEffect(() => {
      if (!data.open || !editable || !pageId) return;
      setData({});
      void choose();
    }, []);

    if (!photos.length && !set) return editable ? h("button", { type: "button", className: "im-choose", onClick: choose }, "🖼️ ", T.choose) : null;
    return h(
      "figure",
      { style: { margin: 0 } },
      set && pageId
        ? h(SetGrid, { key: set.sig, set, missing })
        : set
          ? h("div", { className: "im-missing" }, missing)
          : h("div", { className: `im-photos${photos.length === 1 ? " im-one" : ""}` }, ...photos.map((p) => h(Photo, { key: p.sig, photo: p, missing }))),
      editable
        ? h("input", {
            className: "im-input",
            style: { width: "100%", border: 0, textAlign: "center" },
            placeholder: T.caption,
            "aria-label": T.caption,
            value: data.caption ?? "",
            onChange: (e) => save({ ...(set ? { set, name: data.name, cover: data.cover } : { photos }) }, e.target.value),
          })
        : data.caption && h("figcaption", { style: { textAlign: "center", fontSize: 14, opacity: 0.7 } }, data.caption),
      editable && h(Button, { type: "button", variant: "ghost", className: "nootion-hover-only", onClick: choose }, T.change),
    );
  }

  nootion.registerBlock("photos", Photos);
  // The key is typed once, in "My account › Connected services".
  nootion.registerAccountForm(Connect);
}
