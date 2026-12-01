export function token(value, label) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value)) {
    throw new TypeError("Invalid " + label);
  }
  return value;
}

export function textValue(value, label, max = 4000) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError("Invalid " + label);
  }
  return value;
}

export function timestamp(value) {
  const format = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
  if (typeof value !== "string" || !format.test(value)) throw new TypeError("Invalid timestamp");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) ||
      date.toISOString() !== (value.includes(".") ? value : value.replace("Z", ".000Z"))) {
    throw new TypeError("Invalid timestamp");
  }
  return date.toISOString();
}

export function webUrl(value) {
  textValue(value, "URL", 2048);
  const parts = /^(https?):\/\/([a-z0-9.-]+)(?::([0-9]+))?(\/[^\s?#\\]*)?(?:\?([^\s#\\]*))?(?:#[^\s\\]*)?$/i.exec(value);
  if (!parts || !parts[2].split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) ||
      /%(?![0-9a-f]{2})/i.test(value)) {
    throw new TypeError("Expected an absolute HTTP(S) DNS URL without credentials");
  }
  const scheme = parts[1].toLowerCase();
  const host = parts[2].toLowerCase();
  const port = parts[3] === undefined ? null : Number(parts[3]);
  if (port !== null && (port < 1 || port > 65535)) throw new TypeError("Invalid URL port");
  const suffix = port === null || port === (scheme === "https" ? 443 : 80) ? "" : ":" + port;
  const query = (parts[5] ?? "").split("&").filter(pair => {
    const key = decodeURIComponent(pair.split("=")[0]);
    if (/^(api[_-]?key|access[_-]?token|token|password|secret|signature|sig|x-amz-.+)$/i.test(key)) {
      throw new TypeError("URL query contains a credential-like field");
    }
    return pair && !/^(utm_.*|gclid|fbclid)$/i.test(key);
  }).join("&");
  return scheme + "://" + host + suffix + (parts[4] ?? "/") + (query ? "?" + query : "");
}

export function normalizeFeed(feed) {
  if (feed?.schema !== "evidence-feed/1" || !Array.isArray(feed.records) || feed.records.length > 100) {
    throw new TypeError("Expected evidence-feed/1 with up to 100 records");
  }
  const sourceId = token(feed.source_id, "source ID");
  const keys = new Set();
  const records = feed.records.map(row => {
    const scope = token(row.scope, "scope");
    const id = token(row.id, "record ID");
    const key = [sourceId, scope, id].join("/");
    if (keys.has(key)) throw new TypeError("Duplicate feed record key");
    keys.add(key);
    const topics = row.topics;
    if (!Array.isArray(topics) || topics.length < 1 || topics.length > 10) {
      throw new TypeError("Expected one to ten topics");
    }
    return {
      key, id, scope, source_id: sourceId,
      kind: token(row.kind, "record kind"),
      title: textValue(row.title, "title", 200),
      text: textValue(row.text, "source text"),
      url: webUrl(row.url),
      observed_at: timestamp(row.observed_at),
      topics: [...new Set(topics.map(topic => token(topic, "topic")))].sort(),
    };
  });
  return { schema: "evidence-feed/1", source_id: sourceId, records };
}
