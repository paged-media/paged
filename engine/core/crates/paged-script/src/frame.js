// `paged.frame(id)`: a proxy whose `prop = value` writes go through
// paged.set and whose reads go through paged.get.
(function () {
  const baseSet = paged.set;
  const baseGet = paged.get;
  paged.frame = function (id) {
    return new Proxy(
      {},
      {
        set(_t, prop, value) {
          // A refused write throws (finding SCR-12): a
          // script must not run on as if it landed. The
          // trap's `false` alone is silent outside strict
          // mode, so the refusal is raised here.
          if (baseSet(id, String(prop), value) !== true) {
            throw new TypeError(
              "paged.frame(" +
                JSON.stringify(id) +
                ")." +
                String(prop) +
                ": the write was refused",
            );
          }
          return true;
        },
        get(_t, prop) {
          const raw = baseGet(id, String(prop));
          if (raw === null || raw === undefined) return null;
          try {
            return JSON.parse(raw);
          } catch (_) {
            return raw;
          }
        },
      },
    );
  };
})();
