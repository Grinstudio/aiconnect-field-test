// Lookups on the local WordPress site that are not part of the MCP endpoint under test.
import { assertLocal, targets } from './config.mjs';

/**
 * The id of a published page, by slug, from the standard WordPress REST API.
 * Post ids depend on the order a site was seeded in; slugs do not, so probes ask by slug.
 */
export async function pageId(slug) {
  const url = new URL(`/wp-json/wp/v2/pages?slug=${encodeURIComponent(slug)}&_fields=id`, targets.wordpress);
  const response = await fetch(assertLocal(url.href));
  const [page] = await response.json();
  if (!page) throw new Error(`No page "${slug}" on the test site. Run fixtures/wordpress/seed.php first.`);
  return page.id;
}
