import { textValue, timestamp, token, webUrl } from "./feed.mjs";

function schemaUrl(value) {
  const url = webUrl(value);
  if (!url.startsWith("https://")) throw new TypeError("Structured data URLs must use HTTPS");
  return url;
}

export function structuredData(record) {
  const name = textValue(record.title, "page title", 180);
  const page = schemaUrl(record.url);
  const description = textValue(record.description, "description", 500);
  const type = record.type;
  const entity = { "@context": "https://schema.org", "@type": type, "@id": page + "#main", url: page };
  if (type === "Article" || type === "BlogPosting" || type === "NewsArticle") {
    const datePublished = timestamp(record.published_at);
    const dateModified = timestamp(record.modified_at ?? record.published_at);
    if (dateModified < datePublished) throw new TypeError("Modified date predates publication");
    const author = record.author;
    if (!["Person", "Organization"].includes(author?.type)) throw new TypeError("Invalid author type");
    const image = record.images ?? [];
    if (!Array.isArray(image) || image.length > 10) throw new TypeError("Invalid image list");
    return {
      ...entity, headline: name, description, datePublished, dateModified,
      author: { "@type": author.type, name: textValue(author.name, "author name", 120),
        ...(author.url ? { url: schemaUrl(author.url) } : {}) },
      ...(image.length ? { image: [...new Set(image.map(schemaUrl))] } : {}),
      mainEntityOfPage: { "@type": "WebPage", "@id": page },
    };
  }
  if (type === "Car") {
    if (!Number.isInteger(record.model_year) || record.model_year < 1886 || record.model_year > 2100) {
      throw new TypeError("Invalid model year");
    }
    const market = token(record.market, "market");
    const modelDate = record.model_date;
    if (modelDate !== undefined) {
      if (typeof modelDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(modelDate)) {
        throw new TypeError("Invalid model date");
      }
      timestamp(modelDate + "T00:00:00Z");
    }
    return {
      ...entity, name, description, brand: { "@type": "Brand", name: textValue(record.make, "make", 80) },
      model: textValue(record.model, "model", 80),
      ...(modelDate ? { vehicleModelDate: modelDate } : {}),
      ...(record.trim ? { vehicleConfiguration: textValue(record.trim, "trim", 80) } : {}),
      additionalProperty: [
        { "@type": "PropertyValue", name: "market", value: market },
        { "@type": "PropertyValue", name: "model year", value: record.model_year },
      ],
    };
  }
  throw new TypeError("Unsupported schema type");
}

export function renderJsonLd(entity) {
  const json = JSON.stringify(entity, null, 2).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return '<script type="application/ld+json">\n' + json + "\n</script>";
}

export function auditStructuredData({ primary, page }) {
  const expected = structuredData(page);
  const fields = Object.keys(expected);
  const actual = primary ?? {};
  const differences = fields.filter(field => JSON.stringify(expected[field]) !== JSON.stringify(actual[field]));
  const unexpected = Object.keys(actual).filter(field => !fields.includes(field)).sort();
  return { status: differences.length || unexpected.length ? "review_required" : "matches_input", differences, unexpected };
}
