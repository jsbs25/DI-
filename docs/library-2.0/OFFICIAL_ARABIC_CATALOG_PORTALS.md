# ONE Library — Official Arabic Catalog Search Links

Date: 2026-12-15

The unified Library search UI now provides direct, query-preserving links to two major Arabic book catalogs:

- Noor Library: https://www.noor-book.com/?search_for=<encoded query>
- Waqfeya: https://waqfeya.net/search.php?q=<encoded query>&field=all

These are user-initiated official-site searches, not mirrored catalog records. ONE does not scrape Noor's catalogue, copy its book text, bypass access controls, or imply that a book is downloadable. The provider's own item-level availability and rights information remain authoritative.

This is intentionally additive to the unified connector results: Waqfeya and Noor search links are available alongside discovered records, rather than appearing as fake books or being misclassified as importable items.


## Additional unified-source adapters

- OpenITI / KITAB: ONE queries the public metadata endpoint used by the official Explore client (https://kitab-metadata-api.azurewebsites.net/{release}/version/all/). Search is paginated and returns catalog metadata plus a validated OpenITI GitHub provenance link. The default release is the official client's implementation-time default (2025.1.9); set EARTH_ONE_LIBRARY_OPENITI_RELEASE to override it. Records are metadata-only until the individual text version's rights are verified.
- Asfar: ONE searches the Hugging Face Dataset Viewer API for page-level Arabic heritage records. The dataset's CC BY 4.0 normalization license is not treated as a license for every underlying scan. Result links are restricted to HTTPS Archive.org hosts; the connector does not download or import PDFs.
- Alwaraq: the adapter uses the cross-library searchabsone endpoint with the provider's Base64 searchtext parameter. Per-book docid values are retained in result identifiers so separate books do not collapse to one result.
- Noor Book, Islamweb, and Qatar Digital Library remain discovery-only portal adapters. A returned provider link does not imply that ONE can download, copy, or locally import the item; item-level rights and availability must be checked on the provider site.

The connector regression suite includes offline fixtures for OpenITI's API response shape, Asfar's dataset viewer response, and Alwaraq's all-corpus search URL. Provider live checks are still separate from these fixture tests.
