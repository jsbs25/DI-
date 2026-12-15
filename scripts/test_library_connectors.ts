import assert from 'node:assert/strict';
import {
  clearLibraryConnectorCache,
  getLibraryConnector,
  GutenbergConnector,
  InternetArchiveConnector,
  GoogleBooksConnector,
  EuropeanaConnector,
  OpenAlexConnector,
  CrossrefConnector,
  ArxivConnector,
  EuropePmcConnector,
  PmcConnector,
  PubmedConnector,
  ShamelaConnector,
  AsfarConnector,
  OpenITIConnector,
  isLibraryConnectorEnabled,
  OpenLibraryConnector,
  RightsCategory,
  searchLibrary
} from '../server/integrations/libraries/index.ts';

const originalFetch = globalThis.fetch;
const requests: string[] = [];
const shamelaCalls: Array<Record<string, any>> = [];
const sameIsbn = '9780306406157';
const gutenbergFeed = (title = 'Alice Fixture', withFiles = true, useUrnId = false) => `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/"><entry><title>${title}</title><author><name>Lewis Carroll</name></author><dc:language>en</dc:language><id>${useUrnId ? 'urn:gutenberg:11:2' : 'https://www.gutenberg.org/ebooks/11'}</id>${withFiles ? '<link href="https://www.gutenberg.org/files/11/11-0.txt" type="text/plain"/><link href="https://www.gutenberg.org/ebooks/11.epub.images" type="application/epub+zip"/>' : ''}</entry></feed>`;
const gutenbergText = `Title: Alice Fixture\nAuthor: Lewis Carroll\n\n*** START OF THE PROJECT GUTENBERG EBOOK ALICE FIXTURE ***\n\nCHAPTER I\n\nAlice was beginning to get very tired of sitting by her sister on the bank.\n\n*** END OF THE PROJECT GUTENBERG EBOOK ALICE FIXTURE ***`;

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const googlePublicDomain = {
  id: 'pd-volume',
  volumeInfo: {
    title: 'Public Domain Fixture', authors: ['Test Author'], publisher: 'Fixture Press', publishedDate: '1890-01-01',
    description: 'Fixture metadata', language: 'en',
    industryIdentifiers: [{ type: 'ISBN_13', identifier: '9781234567890' }],
    imageLinks: { thumbnail: 'http://books.google.com/books/content?id=pd-volume' },
    canonicalVolumeLink: 'https://books.google.com/books?id=pd-volume',
    previewLink: 'https://books.google.com/books?id=pd-volume&pg=PA1'
  },
  accessInfo: {
    country: 'US', viewability: 'ALL_PAGES', accessViewStatus: 'FULL_PUBLIC_DOMAIN', publicDomain: true,
    webReaderLink: 'https://books.google.com/books?id=pd-volume',
    epub: { isAvailable: true, downloadLink: 'https://books.google.com/books/download?id=pd-volume&format=epub' },
    pdf: { isAvailable: true, downloadLink: 'https://books.google.com/books/download?id=pd-volume&format=pdf' },
    downloadAccess: { restricted: false }
  }
};
const googlePreview = {
  id: 'preview-volume',
  volumeInfo: { title: 'Preview Fixture', authors: ['Preview Author'], language: 'fr', publishedDate: '2020', previewLink: 'https://books.google.com/books?id=preview-volume' },
  accessInfo: { country: 'FR', viewability: 'PARTIAL', accessViewStatus: 'SAMPLE', publicDomain: false, epub: { isAvailable: true, downloadLink: 'https://books.google.com/books/download?id=preview-volume&format=epub' } }
};
const googleNoPages = {
  id: 'metadata-volume',
  volumeInfo: { title: 'Metadata Fixture', authors: ['Metadata Author'] },
  accessInfo: { country: 'US', viewability: 'NO_PAGES', accessViewStatus: 'NONE', publicDomain: false }
};
const googleRestrictedDownload = {
  id: 'restricted-volume',
  volumeInfo: { title: 'Restricted download fixture' },
  accessInfo: { country: 'US', viewability: 'ALL_PAGES', accessViewStatus: 'FULL_PUBLIC_DOMAIN', publicDomain: true, epub: { isAvailable: true, downloadLink: 'https://books.google.com/books/download?id=restricted-volume&format=epub' }, downloadAccess: { restricted: true, deviceAllowed: true } }
};
const googleUnknownDownload = {
  id: 'unknown-download-volume',
  volumeInfo: { title: 'Unknown download fixture' },
  accessInfo: { country: 'US', viewability: 'ALL_PAGES', accessViewStatus: 'FULL_PUBLIC_DOMAIN', publicDomain: true, epub: { isAvailable: true, downloadLink: 'https://books.google.com/books/download?id=unknown-download-volume&format=epub' } }
};
const europeanaItems = [
  {
    id: '/12345/pdm-item', title: ['Illuminated Manuscript'], dcCreator: ['A. Scribe'], dcDescription: ['A manuscript fixture.'],
    year: ['1450'], language: ['eng'], type: 'TEXT', dataProvider: ['Fixture Museum'], isbn: ['9781234567890'],
    edmPreview: ['https://api.europeana.eu/thumbnail/v2/12345/pdm-item.jpg'], edmIsShownAt: ['https://museum.example.org/item/1'],
    edmRights: ['http://creativecommons.org/publicdomain/mark/1.0/']
  },
  {
    id: '/12345/cc-by', title: ['Open Print'], dcCreator: ['B. Artist'], year: ['1901'], language: ['fre'], type: 'IMAGE',
    edmPreview: ['https://api.europeana.eu/thumbnail/v2/12345/cc-by.jpg'], edmRights: ['https://creativecommons.org/licenses/by/4.0/']
  },
  {
    id: '/12345/cc-by-nc', title: ['Non-commercial Photograph'], year: ['1975'],
    edmPreview: ['https://api.europeana.eu/thumbnail/v2/12345/cc-by-nc.jpg'], edmRights: ['https://creativecommons.org/licenses/by-nc/4.0/']
  },
  {
    id: '/12345/inc', title: ['Protected Archive'], type: 'TEXT',
    edmPreview: ['https://api.europeana.eu/thumbnail/v2/12345/inc.jpg'], edmRights: ['http://rightsstatements.org/vocab/InC/1.0/']
  },
  {
    id: '/12345/unknown', title: ['Unknown Rights Object'], edmPreview: ['https://images.example.invalid/private.jpg']
  }
];
const sharedAcademicDoi = '10.5555/shared-paper';
const openAlexWorks = [{
  id: 'https://openalex.org/W1234567890', doi: `https://doi.org/${sharedAcademicDoi}`,
  title: 'Open Research Fixture', publication_year: 2024, language: 'en', type: 'article',
  authorships: [{ author: { display_name: 'A. Researcher' } }],
  primary_location: { source: { display_name: 'Fixture Journal' } },
  open_access: { is_oa: true, oa_status: 'gold' },
  best_oa_location: { landing_page_url: 'https://publisher.example.org/open-paper', license: 'cc-by' }
}];
const openAlexAuthors = [{
  id: 'https://openalex.org/A1234567890', display_name: 'Carl Sagan', orcid: 'https://orcid.org/0000-0001-5672-1884',
  works_count: 831, cited_by_count: 26710, last_known_institutions: [{ display_name: 'Cornell University' }]
}];
const openAlexInstitutions = [{
  id: 'https://openalex.org/I114972647', display_name: 'University of Jordan', country_code: 'JO', type: 'education',
  works_count: 38111, cited_by_count: 1136506, homepage_url: 'http://ju.edu.jo/home.aspx', ror: 'https://ror.org/05k89ew48'
}];
const crossrefWork = {
  DOI: 'HTTPS://DX.DOI.ORG/10.5555/SHARED-PAPER', title: ['Crossref Scholarly Fixture'], author: [{ given: 'B.', family: 'Scholar' }],
  publisher: 'Fixture Publisher', type: 'journal-article', language: 'en',
  'published-print': { 'date-parts': [[2023, 4, 1]] }, 'container-title': ['Fixture Journal'],
  abstract: '<jats:p>Crossref abstract fixture.</jats:p>', license: [{ URL: 'https://publisher.example.org/license', 'content-version': 'vor', start: { 'date-parts': [[2023, 4, 1]] } }]
};
const arxivFeed = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom"><entry><id>http://arxiv.org/abs/2401.12345v2</id><title> A Fixture Paper on Open Systems </title><summary>A public abstract fixture.</summary><published>2024-01-05T00:00:00Z</published><updated>2024-02-01T00:00:00Z</updated><author><name>Jane Doe</name></author><author><name>Ali Example</name></author><arxiv:doi>10.5555/shared-paper</arxiv:doi><arxiv:journal_ref>Fixture Proceedings</arxiv:journal_ref><arxiv:primary_category term="cs.AI"/><category term="cs.LG"/><link href="http://arxiv.org/pdf/2401.12345v2" title="pdf" type="application/pdf"/></entry></feed>`;
const europePmcResults = [
  { id: '9876543', source: 'MED', pmid: '9876543', pmcid: 'PMC9876543', doi: '10.5555/biomed', title: 'Europe PMC Open Article', authorString: 'M. Biologist', journalTitle: 'Open Biology Fixture', pubYear: '2022', isOpenAccess: 'Y', abstractText: 'A biomedical abstract fixture.' },
  { id: '12345678', source: 'MED', pmid: '12345678', title: 'Metadata Only Article', isOpenAccess: 'N' }
];
const pmcSummary = {
  uid: '2468', pubdate: '2021', epubdate: '2021 Sep 3', source: 'Fixture Biology',
  fulljournalname: 'Journal of Fixture Biology', title: 'A PMC Open Article Fixture',
  authors: [{ name: 'T. Scientist', authtype: 'Author' }],
  articleids: [
    { idtype: 'pmcid', value: 'PMC2468' },
    { idtype: 'pmid', value: '12345678' },
    { idtype: 'doi', value: '10.5555/pmc-article' }
  ]
};
const pubmedSummary = {
  uid: '98765432', pubdate: '2023 Jan', source: 'Fixture Medicine',
  fulljournalname: 'Journal of Fixture Medicine', title: 'PubMed Metadata Fixture',
  authors: [{ name: 'R. Clinician' }, { name: 'S. Researcher' }],
  articleids: [
    { idtype: 'pmcid', value: 'PMC9876543' },
    { idtype: 'doi', value: '10.5555/shared-paper' }
  ]
};

async function testGoogleBooks() {
  const oldGoogleKey = process.env.GOOGLE_BOOKS_API_KEY;
  const oldGoogleEnabled = process.env.EARTH_ONE_LIBRARY_GOOGLEBOOKS_ENABLED;
  process.env.GOOGLE_BOOKS_API_KEY = 'connector-test-key-not-a-real-secret';
  process.env.EARTH_ONE_LIBRARY_GOOGLEBOOKS_ENABLED = 'true';
  try {
    const googleBooks = new GoogleBooksConnector();
    const googleResults = await googleBooks.search('world literature', 3);
    assert.equal(googleResults.status, 'ok');
    assert.equal(googleResults.data?.length, 3);
    const googlePD = googleResults.data?.[0];
    assert.equal(googlePD?.title, 'Public Domain Fixture');
    assert.equal(googlePD?.author, 'Test Author');
    assert.equal(googlePD?.publisher, 'Fixture Press');
    assert.equal(googlePD?.year, '1890');
    assert.deepEqual(googlePD?.isbn, ['9781234567890']);
    assert.equal(googlePD?.rights, RightsCategory.PUBLIC_DOMAIN);
    assert.match(googlePD?.rightsNote || '', /US/);
    assert.equal(googlePD?.availability, 'provider-download');
    assert.equal(googlePD?.canImport, true, 'only a source-confirmed public-domain volume with unrestricted official PDF access may be imported as a personal copy');
    assert.equal(googleResults.data?.[1].canImport, false, 'preview-only Google Books volumes are never imported');
    assert.equal(googleResults.data?.[2].canImport, false, 'metadata-only Google Books volumes are never imported');
    assert.ok(googlePD?.coverImage?.startsWith('https://books.google.com/'), 'insecure image URLs are upgraded to HTTPS');
    assert.equal(googleResults.data?.[1].rights, RightsCategory.PREVIEW_ONLY);
    assert.equal(googleResults.data?.[1].availability, 'provider-preview');
    assert.equal(googleResults.data?.[1].downloadLinks?.length, 0, 'preview-only downloads are not exposed');
    assert.equal(googleResults.data?.[2].rights, RightsCategory.METADATA_ONLY);

    const isbnSearch = await googleBooks.search('978-123-456-7890', 1);
    assert.equal(isbnSearch.status, 'ok');
    const isbnRequest = requests.filter(url => url.includes('www.googleapis.com/books/v1/volumes?')).at(-1)!;
    assert.equal(new URL(isbnRequest).searchParams.get('q'), 'isbn:9781234567890');
    assert.equal((await googleBooks.search('author:Test Author', 1)).status, 'ok');
    const authorRequest = requests.filter(url => url.includes('www.googleapis.com/books/v1/volumes?')).at(-1)!;
    assert.equal(new URL(authorRequest).searchParams.get('q'), 'inauthor:Test Author');
    assert.equal(new URL(authorRequest).searchParams.get('maxResults'), '1');
    assert.equal(new URL(authorRequest).searchParams.has('key'), true, 'API key is attached only to the server-side request');
    assert.equal(googleBooks.getSourceInformation().data?.authentication, 'api-key');
    assert.equal((await googleBooks.getBook({ id: '../pd-volume' })).status, 'error');

    const googleDetails = await googleBooks.getBook({ id: 'pd-volume' });
    assert.equal(googleDetails.status, 'ok');
    assert.equal(googleDetails.data?.sourceUrl, 'https://books.google.com/books?id=pd-volume');
    const googleAvailability = await googleBooks.getAvailability({ id: 'pd-volume' });
    assert.equal(googleAvailability.status, 'ok');
    assert.equal((googleAvailability.data as any).viewability, 'ALL_PAGES');
    assert.equal((googleAvailability.data as any).downloadAvailable, true);
    const googleDownloads = await googleBooks.getDownloadLinks({ id: 'pd-volume' });
    assert.equal(googleDownloads.status, 'ok');
    assert.equal(googleDownloads.data?.length, 2);
    assertUnsupported(await googleBooks.getFullText({ id: 'pd-volume' }));
    assertUnsupported(await googleBooks.getDownloadLinks({ id: 'preview-volume' }));
    assert.deepEqual((await googleBooks.getDownloadLinks({ id: 'restricted-volume' })).data, [], 'downloads restricted by Google are withheld');
    assert.deepEqual((await googleBooks.getDownloadLinks({ id: 'unknown-download-volume' })).data, [], 'missing download restriction status fails closed');

    delete process.env.GOOGLE_BOOKS_API_KEY;
    assert.equal(isLibraryConnectorEnabled('googlebooks'), false, 'Google Books stays disabled without an API key');
    const beforeNoKey = requests.length;
    assert.equal((await googleBooks.search('not called', 1)).status, 'error');
    assert.equal(requests.length, beforeNoKey, 'missing API keys never produce external requests');
  } finally {
    if (oldGoogleKey === undefined) delete process.env.GOOGLE_BOOKS_API_KEY;
    else process.env.GOOGLE_BOOKS_API_KEY = oldGoogleKey;
    if (oldGoogleEnabled === undefined) delete process.env.EARTH_ONE_LIBRARY_GOOGLEBOOKS_ENABLED;
    else process.env.EARTH_ONE_LIBRARY_GOOGLEBOOKS_ENABLED = oldGoogleEnabled;
  }
}

async function testEuropeana() {
  const oldKey = process.env.EUROPEANA_API_KEY;
  const oldEnabled = process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED;
  const testKey = 'connector-test-key-not-a-real-secret';
  process.env.EUROPEANA_API_KEY = testKey;
  process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED = 'true';
  clearLibraryConnectorCache();
  try {
    const europeana = new EuropeanaConnector();
    const response = await europeana.search('manuscript', 10);
    assert.equal(response.status, 'ok');
    assert.equal(response.data?.length, 5);

    const pdm = response.data?.[0];
    assert.equal(pdm?.title, 'Illuminated Manuscript');
    assert.equal(pdm?.author, 'A. Scribe');
    assert.equal(pdm?.language, 'eng');
    assert.equal(pdm?.year, '1450');
    assert.deepEqual(pdm?.isbn, ['9781234567890']);
    assert.equal(pdm?.rights, RightsCategory.PUBLIC_DOMAIN);
    assert.equal(pdm?.rightsStatement, 'http://creativecommons.org/publicdomain/mark/1.0/');
    assert.equal(pdm?.licenseUrl, 'https://creativecommons.org/publicdomain/mark/1.0/');
    assert.equal(pdm?.sourceUrl, 'https://www.europeana.eu/item/12345/pdm-item');
    assert.equal(pdm?.sourceName, 'Europeana');
    assert.equal(pdm?.canImport, false, 'Europeana records are never locally imported');
    assert.deepEqual(pdm?.downloadLinks, [], 'media downloads are withheld even for public-domain records');
    assert.equal(pdm?.coverImage, 'https://api.europeana.eu/thumbnail/v2/12345/pdm-item.jpg');
    assert.equal((pdm?.metadata as any)?.resourceType, 'TEXT');
    assert.equal((pdm?.metadata as any)?.provider, 'Fixture Museum');

    const ccBy = response.data?.[1];
    assert.equal(ccBy?.rights, RightsCategory.OPEN_LICENSE);
    assert.ok(ccBy?.coverImage, 'CC BY thumbnail is allowed from a trusted Europeana host');
    assert.equal(ccBy?.licenseUrl, 'https://creativecommons.org/licenses/by/4.0/');
    const nonCommercial = response.data?.[2];
    assert.equal(nonCommercial?.rights, RightsCategory.OPEN_LICENSE);
    assert.equal(nonCommercial?.coverImage, undefined, 'non-commercial license is not assumed safe for display');
    const restricted = response.data?.[3];
    assert.equal(restricted?.rights, RightsCategory.COPYRIGHT_RESTRICTED);
    assert.equal(restricted?.coverImage, undefined);
    const unknown = response.data?.[4];
    assert.equal(unknown?.rights, RightsCategory.UNKNOWN);
    assert.equal(unknown?.coverImage, undefined, 'unknown rights and untrusted image URLs fail closed');
    assert.ok(response.data?.every(record => record.canImport === false && (record.downloadLinks || []).length === 0));
    assert.equal(JSON.stringify(response.data).includes(testKey), false, 'API key is not returned in normalized search records');

    const searchUrl = new URL(requests.find(url => url.includes('api.europeana.eu/record/v2/search.json'))!);
    assert.equal(searchUrl.searchParams.get('query'), 'manuscript');
    assert.equal(searchUrl.searchParams.get('rows'), '10');
    assert.equal(searchUrl.searchParams.get('wskey'), testKey, 'the key is sent only with the server-side API request');

    assert.equal((await europeana.search('author:Mary Shelley', 3)).status, 'ok');
    const authorUrl = new URL(requests.filter(url => url.includes('api.europeana.eu/record/v2/search.json')).at(-1)!);
    assert.equal(authorUrl.searchParams.get('query'), 'proxy_dc_creator:"Mary Shelley"');
    assert.equal(authorUrl.searchParams.get('rows'), '3');

    const detail = await europeana.getBook({ id: 'europeana:/12345/pdm-item' });
    assert.equal(detail.status, 'ok');
    assert.equal(detail.data?.title, 'Record API Manuscript');
    assert.equal(detail.data?.author, 'Record Detail Scribe');
    assert.equal(detail.data?.rights, RightsCategory.PUBLIC_DOMAIN, 'Record API aggregation rights are used');
    assert.equal((await europeana.getMetadata({ identifier: '/12345/pdm-item' })).status, 'ok');
    const availability = await europeana.getAvailability({ identifier: '/12345/pdm-item' });
    assert.equal(availability.status, 'ok');
    assert.equal((availability.data as any)?.fullText, 'unsupported');
    assertUnsupported(await europeana.getFullText({ identifier: '/12345/pdm-item' }));
    assertUnsupported(await europeana.getDownloadLinks({ identifier: '/12345/pdm-item' }));
    assert.equal((await europeana.getBook({ id: '/../unsafe' })).status, 'error', 'invalid record IDs are rejected before requests');

    const duplicate = await searchLibrary('same', { sources: ['openlibrary', 'europeana'], limit: 5 });
    assert.equal(duplicate.results.length, 1, 'exact ISBN matches are deduplicated across Europeana and existing sources');
    assert.equal(duplicate.results[0].alternateSources?.[0].source, 'europeana');
    const europeanaOnly = await searchLibrary('same', { sources: ['europeana'], limit: 5 });
    assert.equal(europeanaOnly.sources[0].status, 'ok');
    assert.equal(europeana.getSourceInformation().data?.authentication, 'api-key');
    assert.equal(JSON.stringify(europeana.getSourceInformation()).includes(testKey), false);

    process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED = 'false';
    assert.equal(isLibraryConnectorEnabled('europeana'), false, 'Europeana has an independent environment switch');
  } finally {
    if (oldKey === undefined) delete process.env.EUROPEANA_API_KEY;
    else process.env.EUROPEANA_API_KEY = oldKey;
    if (oldEnabled === undefined) delete process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED;
    else process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED = oldEnabled;
  }

  delete process.env.EUROPEANA_API_KEY;
  process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED = 'true';
  clearLibraryConnectorCache();
  try {
    assert.equal(isLibraryConnectorEnabled('europeana'), false, 'Europeana remains disabled without a server key');
    const before = requests.length;
    assert.equal((await new EuropeanaConnector().search('no key', 1)).status, 'error');
    const disabled = await searchLibrary('no key', { sources: ['europeana'] });
    assert.equal(disabled.results.length, 0);
    assert.equal(disabled.sources[0].status, 'disabled');
    assert.match(disabled.sources[0].reason || '', /EUROPEANA_API_KEY/);
    assert.equal(requests.length, before, 'no-key searches do not call Europeana');
  } finally {
    if (oldKey === undefined) delete process.env.EUROPEANA_API_KEY;
    else process.env.EUROPEANA_API_KEY = oldKey;
    if (oldEnabled === undefined) delete process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED;
    else process.env.EARTH_ONE_LIBRARY_EUROPEANA_ENABLED = oldEnabled;
    clearLibraryConnectorCache();
  }
}

async function testFreeAcademicConnectors() {
  clearLibraryConnectorCache();
  const openAlex = new OpenAlexConnector();
  const openAlexResponse = await openAlex.search('artificial intelligence', 2);
  assert.equal(openAlexResponse.status, 'ok', 'OpenAlex basic search works without an API key');
  const openAlexRecord = openAlexResponse.data?.[0];
  assert.equal(openAlexRecord?.title, 'Open Research Fixture');
  assert.equal(openAlexRecord?.author, 'A. Researcher');
  assert.equal(openAlexRecord?.rights, RightsCategory.OPEN_LICENSE, 'the fixture declares a CC BY license');
  assert.equal(openAlexRecord?.canImport, false, 'OpenAlex access signals never authorize local import');
  assert.equal(openAlexRecord?.providerFullTextUrl, 'https://publisher.example.org/open-paper');
  assert.equal(openAlex.getSourceInformation().data?.authentication, 'none');
  const openAlexSearchUrl = new URL(requests.filter(url => url.includes('api.openalex.org/works?')).at(-1)!);
  assert.equal(openAlexSearchUrl.searchParams.get('search'), 'artificial intelligence');
  assert.equal(openAlexSearchUrl.searchParams.has('api_key'), false);
  const openAlexAuthorResponse = await openAlex.search('author:Carl Sagan', 2);
  assert.equal(openAlexAuthorResponse.status, 'ok', 'OpenAlex author prefix searches the official Authors API');
  const openAlexAuthor = openAlexAuthorResponse.data?.[0];
  assert.equal(openAlexAuthor?.title, 'Carl Sagan');
  assert.equal(openAlexAuthor?.sourceUrl, 'https://openalex.org/A1234567890');
  assert.equal(openAlexAuthor?.rights, RightsCategory.METADATA_ONLY);
  assert.equal(openAlexAuthor?.canImport, false);
  assert.equal((openAlexAuthor?.metadata as any)?.resourceType, 'author');
  assert.deepEqual((openAlexAuthor?.metadata as any)?.affiliations, ['Cornell University']);
  const openAlexAuthorUrl = new URL(requests.filter(url => url.includes('api.openalex.org/authors?')).at(-1)!);
  assert.equal(openAlexAuthorUrl.searchParams.get('search'), 'Carl Sagan');
  assert.equal(openAlexAuthorUrl.searchParams.get('select'), 'id,display_name,orcid,works_count,cited_by_count,last_known_institutions');
  assert.equal(openAlexAuthorUrl.searchParams.has('api_key'), false);

  const openAlexInstitutionResponse = await openAlex.search('institution:University of Jordan', 2);
  assert.equal(openAlexInstitutionResponse.status, 'ok', 'OpenAlex institution prefix searches the official Institutions API');
  const openAlexInstitution = openAlexInstitutionResponse.data?.[0];
  assert.equal(openAlexInstitution?.title, 'University of Jordan');
  assert.equal(openAlexInstitution?.sourceUrl, 'https://openalex.org/I114972647');
  assert.equal(openAlexInstitution?.rights, RightsCategory.METADATA_ONLY);
  assert.equal(openAlexInstitution?.canImport, false);
  assert.equal((openAlexInstitution?.metadata as any)?.resourceType, 'institution');
  assert.equal((openAlexInstitution?.metadata as any)?.countryCode, 'JO');
  const openAlexInstitutionUrl = new URL(requests.filter(url => url.includes('api.openalex.org/institutions?')).at(-1)!);
  assert.equal(openAlexInstitutionUrl.searchParams.get('search'), 'University of Jordan');
  assert.equal(openAlexInstitutionUrl.searchParams.has('api_key'), false);

  const openAlexDetail = await openAlex.getBook({ id: 'W1234567890' });
  assert.equal(openAlexDetail.status, 'ok');
  assert.equal((await openAlex.getBook({ id: 'A1234567890' })).data?.title, 'Carl Sagan');
  assert.equal((await openAlex.getBook({ id: 'I114972647' })).data?.title, 'University of Jordan');
  assert.equal((await openAlex.getAvailability({ id: 'W1234567890' })).status, 'ok');
  assertUnsupported(await openAlex.getFullText({ id: 'W1234567890' }));
  assertUnsupported(await openAlex.getDownloadLinks({ id: 'W1234567890' }));
  assert.equal((await openAlex.getBook({ id: '../unsafe' })).status, 'error');

  const crossref = new CrossrefConnector();
  const crossrefResponse = await crossref.search('author:Fixture Scholar', 3);
  assert.equal(crossrefResponse.status, 'ok', 'Crossref public REST API works without credentials');
  const crossrefRecord = crossrefResponse.data?.[0];
  assert.equal(crossrefRecord?.title, 'Crossref Scholarly Fixture');
  assert.equal(crossrefRecord?.author, 'B. Scholar');
  assert.equal(crossrefRecord?.doi, sharedAcademicDoi, 'DOI URLs and case variants normalize to the same exact DOI');
  assert.equal(crossrefRecord?.year, '2023');
  assert.equal(crossrefRecord?.rights, RightsCategory.METADATA_ONLY);
  assert.equal(crossrefRecord?.canImport, false);
  assert.equal(crossrefRecord?.licenseUrl, undefined, 'reported publisher license metadata is not silently asserted as reuse permission');
  assert.equal((crossrefRecord?.metadata as any)?.licenses?.[0]?.contentVersion, 'vor');
  assert.equal(crossref.getSourceInformation().data?.authentication, 'none');
  const crossrefSearchUrl = new URL(requests.filter(url => url.includes('api.crossref.org/works?')).at(-1)!);
  assert.equal(crossrefSearchUrl.searchParams.get('query.author'), 'Fixture Scholar');
  const crossrefDetail = await crossref.getBook({ doi: sharedAcademicDoi });
  assert.equal(crossrefDetail.status, 'ok');
  assert.equal(crossrefDetail.data?.sourceUrl, `https://doi.org/${sharedAcademicDoi}`);
  assert.equal((await crossref.getAvailability({ doi: sharedAcademicDoi })).status, 'ok');
  assertUnsupported(await crossref.getFullText({ doi: sharedAcademicDoi }));
  assertUnsupported(await crossref.getDownloadLinks({ doi: sharedAcademicDoi }));

  const arxiv = new ArxivConnector();
  const arxivResponse = await arxiv.search('author:Jane Doe', 4);
  assert.equal(arxivResponse.status, 'ok', 'arXiv Atom API is queried without credentials');
  const arxivRecord = arxivResponse.data?.[0];
  assert.equal(arxivRecord?.title, 'A Fixture Paper on Open Systems');
  assert.deepEqual(arxivRecord?.authors, ['Jane Doe', 'Ali Example']);
  assert.equal(arxivRecord?.year, '2024');
  assert.equal(arxivRecord?.doi, sharedAcademicDoi);
  assert.equal(arxivRecord?.sourceUrl, 'https://arxiv.org/abs/2401.12345v2');
  assert.equal(arxivRecord?.providerFullTextUrl, 'https://arxiv.org/pdf/2401.12345v2');
  assert.equal(arxivRecord?.rights, RightsCategory.OPEN_ACCESS);
  assert.equal(arxivRecord?.canImport, false);
  assert.deepEqual((arxivRecord?.metadata as any)?.categories, ['cs.AI', 'cs.LG']);
  assert.equal(arxiv.getSourceInformation().data?.authentication, 'none');
  const arxivSearchUrl = new URL(requests.filter(url => url.includes('export.arxiv.org/api/query')).at(-1)!);
  assert.equal(arxivSearchUrl.searchParams.get('search_query'), 'au:"Jane Doe"');
  assertUnsupported(await arxiv.getFullText({ id: '2401.12345v2' }));
  assertUnsupported(await arxiv.getDownloadLinks({ id: '2401.12345v2' }));
  assert.equal((await arxiv.getBook({ id: '../unsafe' })).status, 'error');

  const europePmc = new EuropePmcConnector();
  const europePmcResponse = await europePmc.search('cancer', 5);
  assert.equal(europePmcResponse.status, 'ok', 'Europe PMC search requires no API key');
  const openArticle = europePmcResponse.data?.[0];
  assert.equal(openArticle?.title, 'Europe PMC Open Article');
  assert.equal(openArticle?.rights, RightsCategory.OPEN_ACCESS);
  assert.equal(openArticle?.sourceUrl, 'https://europepmc.org/articles/PMC9876543');
  assert.equal(openArticle?.providerFullTextUrl, 'https://europepmc.org/articles/PMC9876543');
  assert.equal(openArticle?.canImport, false);
  assert.equal(europePmcResponse.data?.[1].rights, RightsCategory.METADATA_ONLY);
  assert.equal(europePmc.getSourceInformation().data?.authentication, 'none');
  const europePmcUrl = new URL(requests.filter(url => url.includes('europepmc/webservices/rest/search?')).at(-1)!);
  assert.equal(europePmcUrl.searchParams.get('query'), 'cancer');
  assertUnsupported(await europePmc.getFullText({ identifier: 'PMCID:PMC9876543' }));
  assertUnsupported(await europePmc.getDownloadLinks({ identifier: 'PMCID:PMC9876543' }));
  assert.equal((await europePmc.getBook({ id: '../unsafe' })).status, 'error');

  const pmc = new PmcConnector();
  const pmcResponse = await pmc.search('author:T. Scientist', 2);
  assert.equal(pmcResponse.status, 'ok', 'PubMed Central E-utilities search needs no API key');
  const pmcRecord = pmcResponse.data?.[0];
  assert.equal(pmcRecord?.title, 'A PMC Open Article Fixture');
  assert.equal(pmcRecord?.author, 'T. Scientist');
  assert.equal(pmcRecord?.year, '2021');
  assert.equal(pmcRecord?.doi, '10.5555/pmc-article');
  assert.equal(pmcRecord?.identifier, 'PMCID:PMC2468');
  assert.equal(pmcRecord?.rights, RightsCategory.UNKNOWN);
  assert.equal(pmcRecord?.canImport, false, 'free reading access never authorizes a local copy');
  assert.equal(pmcRecord?.sourceUrl, 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2468/');
  assert.equal(pmcRecord?.providerFullTextUrl, 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2468/');
  assert.match(pmcRecord?.rightsNote || '', /item-level license must be checked/i);
  assert.equal(pmc.getSourceInformation().data?.authentication, 'none');
  const pmcSearchUrl = new URL(requests.filter(url => url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi')).at(-1)!);
  assert.equal(pmcSearchUrl.searchParams.get('db'), 'pmc');
  assert.match(pmcSearchUrl.searchParams.get('term') || '', /\[Author\]/);
  assert.doesNotMatch(pmcSearchUrl.searchParams.get('term') || '', /free fulltext\[filter\]/i);
  assert.equal(pmcSearchUrl.searchParams.has('api_key'), false);
  const pmcSummaryUrl = new URL(requests.filter(url => url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi')).at(-1)!);
  assert.equal(pmcSummaryUrl.searchParams.get('id'), '2468');
  assert.equal(pmcSummaryUrl.searchParams.has('api_key'), false);
  const pmcDetail = await pmc.getBook({ id: 'pmc:2468' });
  assert.equal(pmcDetail.status, 'ok', 'PMC UID lookup returns a provider-backed record');
  assertUnsupported(await pmc.getFullText({ identifier: 'PMCID:PMC2468' }));
  assertUnsupported(await pmc.getDownloadLinks({ identifier: 'PMCID:PMC2468' }));

  const pubmed = new PubmedConnector();
  const pubmedResponse = await pubmed.search('author:R. Clinician', 2);
  assert.equal(pubmedResponse.status, 'ok', 'PubMed E-utilities search works without an API key');
  const pubmedRecord = pubmedResponse.data?.[0];
  assert.equal(pubmedRecord?.title, 'PubMed Metadata Fixture');
  assert.deepEqual(pubmedRecord?.authors, ['R. Clinician', 'S. Researcher']);
  assert.equal(pubmedRecord?.year, '2023');
  assert.equal(pubmedRecord?.doi, '10.5555/shared-paper');
  assert.equal(pubmedRecord?.identifier, 'PMID:98765432');
  assert.equal(pubmedRecord?.sourceUrl, 'https://pubmed.ncbi.nlm.nih.gov/98765432/');
  assert.equal(pubmedRecord?.providerFullTextUrl, undefined, 'a linked PMCID is not claimed as a verified full-text entitlement');
  assert.equal(pubmedRecord?.rights, RightsCategory.METADATA_ONLY);
  assert.match(pubmedRecord?.rightsNote || '', /ncbi\.nlm\.nih\.gov\/About\/disclaimer\.html/);
  assert.equal(pubmedRecord?.canImport, false);
  assert.deepEqual(pubmedRecord?.downloadLinks, []);
  assert.equal(pubmed.getSourceInformation().data?.authentication, 'none');
  const pubmedSearchUrl = new URL(requests.filter(url => url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi') && new URL(url).searchParams.get('db') === 'pubmed').at(-1)!);
  assert.equal(pubmedSearchUrl.searchParams.get('db'), 'pubmed');
  assert.match(pubmedSearchUrl.searchParams.get('term') || '', /\[AU\]/);
  assert.equal(pubmedSearchUrl.searchParams.has('api_key'), false);
  const pubmedSummaryUrl = new URL(requests.filter(url => url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi') && new URL(url).searchParams.get('db') === 'pubmed').at(-1)!);
  assert.equal(pubmedSummaryUrl.searchParams.get('id'), '98765432');
  assert.equal(pubmedSummaryUrl.searchParams.has('api_key'), false);
  assert.equal((await pubmed.getBook({ doi: sharedAcademicDoi })).status, 'ok', 'PubMed supports DOI metadata lookup');
  const pubmedDoiUrl = new URL(requests.filter(url => url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi') && new URL(url).searchParams.get('db') === 'pubmed').at(-1)!);
  assert.match(pubmedDoiUrl.searchParams.get('term') || '', /"10\.5555\/shared-paper"\[AID\]/);
  assert.equal((await pubmed.getBook({ identifier: 'PMCID:PMC9876543' })).status, 'ok', 'PubMed can resolve an explicit PMCID');
  const pubmedPmcidUrl = new URL(requests.filter(url => url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi') && new URL(url).searchParams.get('db') === 'pubmed').at(-1)!);
  assert.match(pubmedPmcidUrl.searchParams.get('term') || '', /PMC9876543\[PMC\]/);
  assert.equal((await pubmed.getAvailability({ id: '98765432' })).status, 'ok');
  assertUnsupported(await pubmed.getFullText({ id: '98765432' }));
  assertUnsupported(await pubmed.getDownloadLinks({ id: '98765432' }));
  assert.equal((await pubmed.getBook({ id: '../unsafe' })).status, 'error');

  clearLibraryConnectorCache();
  const duplicate = await searchLibrary('same', { sources: ['openalex', 'crossref', 'pubmed'], limit: 3 });
  assert.equal(duplicate.results.length, 1, 'academic records merge only on an exact DOI across index providers');
  assert.equal(duplicate.results[0].alternateSources?.[0].source, 'crossref');
  assert.equal(duplicate.results[0].alternateSources?.[1].source, 'pubmed');
}

function archiveDoc(query: string) {
  if (query.includes('same')) return [{ identifier: 'item-same', title: 'Same Book — Archive Edition', isbn: ['0306406152'], rights: '', restricted: false, format: ['DjVuTXT'] }];
  if (query.includes('rights-conflict-pd')) return [{ identifier: 'item-rights-conflict-pd', title: 'Conflicting public-domain statement', rights: 'Public Domain; All rights reserved', restricted: false, format: ['DjVuTXT'] }];
  if (query.includes('rights-conflict-license')) return [{ identifier: 'item-rights-conflict-license', title: 'Conflicting open-license statement', rights: 'CC BY 4.0; In Copyright', restricted: false, format: ['DjVuTXT'] }];
  if (query.includes('invalidisbn')) return [{ identifier: '9781234567890', title: 'Invalid ISBN duplicate', isbn: ['9781234567890'], rights: '', restricted: false, format: ['DjVuTXT'] }];
  if (query.includes('source-id-collision')) return [{ identifier: '11', title: 'Provider-scoped source ID fixture', rights: '', restricted: false, format: ['DjVuTXT'] }];
  if (query.includes('open')) return [{ identifier: 'item-open', title: 'Open Rights', rights: 'CC BY 4.0', restricted: false, format: ['DjVuTXT'] }];
  return [{ identifier: 'item-unknown', title: 'Unknown Rights', rights: '', restricted: false, format: ['DjVuTXT'] }];
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  requests.push(url.toString());

  if (url.hostname === 'kitab-metadata-api.azurewebsites.net' && url.pathname === '/2025.1.9/version/all/') {
    assert.equal(url.searchParams.get('page'), '1');
    assert.equal(url.searchParams.get('page_size'), '5');
    assert.equal(url.searchParams.get('search'), 'ابن خلدون');
    return json({
      count: 2,
      results: [
        {
          id: 101,
          version_code: '0748AH/Abd-al-Rahman-Ibn-Khaldun/Kitab_al-Ibar',
          version_uri: '0748AH.Abd-al-Rahman-Ibn-Khaldun.Kitab_al-Ibar',
          language: 'ara',
          text: {
            title_lat_prefered: 'The Muqaddimah',
            title_ar_prefered: 'مقدمة ابن خلدون',
            author: [{ author_lat_prefered: 'Ibn Khaldun', author_ar_prefered: 'ابن خلدون', date: '0808' }]
          },
          release_version: {
            url: 'https://raw.githubusercontent.com/OpenITI/0748AH/master/data/0748AH.Abd-al-Rahman-Ibn-Khaldun.Kitab_al-Ibar.mARkdown',
            release_code: '2025.1.9',
            analysis_priority: 'pri'
          },
          text_type: 'text',
          tags: 'تاريخ، تراجم'
        },
        {
          id: 102,
          book: '0799AH.TestAuthor.TestBookTitle',
          author: '0799AH.TestAuthor',
          date: '0850',
          url: 'https://example.invalid/private-copy.mARkdown'
        }
      ]
    });
  }

  if (url.hostname === 'datasets-server.huggingface.co' && url.pathname === '/search') {
    assert.equal(url.searchParams.get('dataset'), 'HeshamHaroon/asfar');
    assert.equal(url.searchParams.get('config'), 'default');
    assert.equal(url.searchParams.get('split'), 'train');
    assert.equal(url.searchParams.get('query'), 'ابن خلدون');
    return json({
      rows: [
        { row: {
          book_title: 'مقدمة ابن خلدون',
          author: 'ابن خلدون',
          item_id: 'asfar-archive-001',
          page: 1,
          source_detail_url: 'https://archive.org/details/asfar-archive-001',
          pdf_url: 'https://archive.org/download/asfar-archive-001/asfar-archive-001.pdf',
          text_norm: 'نموذج نصي للبحث فقط'
        } }
      ]
    });
  }

  if (url.hostname === 'www.noor-book.com' && url.pathname === '/') {
    assert.equal(url.searchParams.get('search_for'), 'ابن خلدون');
    return new Response('<html><a href="/book/123456">مقدمة ابن خلدون</a></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  }

  if (url.hostname === 'www.islamweb.net' && url.pathname === '/ar/library/') {
    assert.equal(url.searchParams.get('q'), 'ابن خلدون');
    return new Response('<html><a href="/ar/library/content/3/84/index.php">مقدمة ابن خلدون</a></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  }

  if (url.hostname === 'www.qdl.qa' && url.pathname.startsWith('/en/search/site/')) {
    return new Response('<html><a href="/en/archive/collections/manuscripts/item/123">Manuscript of Ibn Khaldun</a></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  }

  if (url.hostname === 'www.alwaraq.net' && url.pathname === '/Core/SearchServlet/searchabsone') {
    const encodedQuery = url.searchParams.get('searchtext') || '';
    assert.equal(Buffer.from(encodedQuery, 'base64').toString('utf8'), 'ابن خلدون');
    return new Response('<html><a href="/Core/SearchServlet/searchone?docid=3269&offset=1">مقدمة ابن خلدون</a></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  }

  if (url.hostname === 'mcp.shamela.ws') {
    const body = JSON.parse(String(init?.body || '{}'));
    shamelaCalls.push(body);
    const results = {
      layers: [{ key: 'main', results: [
        { book_id: 123, page_id: 45, title: 'مقدمة ابن خلدون', author: 'ابن خلدون', preview: 'PRIVATE PREVIEW TEXT' },
        { book_id: 123, page_id: 46, title: 'مقدمة ابن خلدون', author: 'ابن خلدون' },
        { book_id: 456, page_id: 78, title: 'كتاب تاريخي', author: 'مؤلف آخر' }
      ] }],
      evidence: { sources: [{ book_id: 123, page_id: 45, text: 'PRIVATE FULL TEXT MUST NOT LEAK' }] }
    };
    return json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(results) }] } });
  }

  if (url.hostname === 'openlibrary.org' && url.pathname === '/search.json') {
    const q = url.searchParams.get('q') || '';
    if (q === 'same') {
      return json({ docs: [{ key: '/works/OL3W', title: 'Same Book', author_name: ['A. Author'], isbn: [sameIsbn], language: ['eng'] }] });
    }
    if (q === 'borrowable' || q === 'public-access') {
      const access = q === 'borrowable' ? 'borrowable' : 'public';
      return json({ docs: [{ key: '/works/OL4W', title: 'Open Library Access Fixture', author_name: ['A. Author'], editions: { docs: [{ key: '/books/OL4M', ebook_access: access }] } }] });
    }
    if (q === 'same-source-id') {
      return json({ docs: [
        { key: '/works/OL5W', title: 'Repeated Provider Record', author_name: ['A. Author'] },
        { key: '/works/OL5W', title: 'Repeated Provider Record', author_name: ['A. Author'] }
      ] });
    }
    if (q === 'different-editions') {
      return json({ docs: [
        { key: '/works/OL6W', title: 'Same Work, Separate Edition', isbn: ['9780306406157'] },
        { key: '/works/OL7W', title: 'Same Work, Separate Edition', isbn: ['9780131103627'] }
      ] });
    }
    if (q === 'same-work-different-edition-id') {
      return json({ docs: [
        { key: '/works/OL10W', title: 'One Work, Two Edition Records', isbn: ['9780306406157'] },
        { key: '/works/OL10W', title: 'One Work, Two Edition Records', isbn: ['9780131103627'] }
      ] });
    }
    if (q === 'invalidisbn') {
      return json({ docs: [{ key: '/works/OL8W', title: 'Invalid ISBN duplicate', isbn: ['9781234567890'] }] });
    }
    if (q === 'source-id-collision') {
      return json({ docs: [{ key: '/works/OL9W', title: 'Provider-scoped source ID fixture' }] });
    }
    return json({ docs: [
      { key: '/works/OL1W', title: 'Example Book', author_name: ['A. Author'], first_publish_year: 1900, cover_i: 42, language: ['eng'], isbn: ['1111111111'], editions: { docs: [{ publisher: ['Example Press'], ebook_access: 'public' }] } },
      { key: '/works/OL2W', title: 'Example Book: A Similar Title', author_name: ['B. Author'], isbn: ['2222222222'] }
    ] });
  }
  if (url.hostname === 'openlibrary.org' && url.pathname === '/works/OL1W.json') return json({ title: 'Example Book', description: 'Metadata only' });
  if (url.hostname === 'www.googleapis.com' && /^\/books\/v1\/volumes\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
    const id = url.pathname.split('/').at(-1);
    return json(id === 'pd-volume' ? googlePublicDomain : id === 'preview-volume' ? googlePreview : id === 'restricted-volume' ? googleRestrictedDownload : id === 'unknown-download-volume' ? googleUnknownDownload : googleNoPages);
  }
  if (url.hostname === 'www.googleapis.com' && url.pathname === '/books/v1/volumes') {
    const q = url.searchParams.get('q') || '';
    const items = q.startsWith('isbn:') ? [googlePublicDomain] : [googlePublicDomain, googlePreview, googleNoPages];
    return json({ totalItems: items.length, items });
  }
  if (url.hostname === 'api.europeana.eu' && url.pathname === '/record/v2/search.json') {
    const query = url.searchParams.get('query') || '';
    const sameBook = {
      id: '/12345/same-isbn', title: ['Same Book in Europeana'], isbn: [sameIsbn],
      edmRights: ['http://creativecommons.org/publicdomain/zero/1.0/']
    };
    return json({ success: true, apikey: 'fixture-key-echo-must-not-leak', items: query === 'same' ? [sameBook] : europeanaItems });
  }
  if (url.hostname === 'api.europeana.eu' && url.pathname === '/record/v2/12345/pdm-item.json') {
    return json({
      success: true,
      apikey: 'fixture-key-echo-must-not-leak',
      object: {
        about: '/12345/pdm-item', title: ['Record API Manuscript'], language: ['eng'], year: ['1450'], type: 'TEXT',
        proxies: [{ dcCreator: ['Record Detail Scribe'] }],
        aggregations: [{ edmRights: ['http://creativecommons.org/publicdomain/mark/1.0/'], edmPreview: ['https://api.europeana.eu/thumbnail/v2/12345/pdm-item.jpg'] }]
      }
    });
  }
  if (url.hostname === 'api.openalex.org' && /^\/works(?:\/W\d+)?$/.test(url.pathname)) {
    return json(url.pathname.endsWith('/W1234567890') ? openAlexWorks[0] : { results: openAlexWorks });
  }
  if (url.hostname === 'api.openalex.org' && /^\/authors(?:\/A\d+)?$/.test(url.pathname)) {
    return json(url.pathname.endsWith('/A1234567890') ? openAlexAuthors[0] : { results: openAlexAuthors });
  }
  if (url.hostname === 'api.openalex.org' && /^\/institutions(?:\/I\d+)?$/.test(url.pathname)) {
    return json(url.pathname.endsWith('/I114972647') ? openAlexInstitutions[0] : { results: openAlexInstitutions });
  }
  if (url.hostname === 'api.crossref.org' && /^\/works(?:\/10\.5555\/shared-paper)?$/.test(url.pathname)) {
    return json(url.pathname === '/works' ? { message: { items: [crossrefWork] } } : { message: crossrefWork });
  }
  if (url.hostname === 'export.arxiv.org' && url.pathname === '/api/query') {
    return new Response(arxivFeed, { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
  }
  if (url.hostname === 'www.ebi.ac.uk' && url.pathname === '/europepmc/webservices/rest/search') {
    return json({ resultList: { result: europePmcResults } });
  }
  if (url.hostname === 'eutils.ncbi.nlm.nih.gov' && url.pathname.endsWith('/esearch.fcgi')) {
    return json({ esearchresult: { idlist: [url.searchParams.get('db') === 'pubmed' ? '98765432' : '2468'] } });
  }
  if (url.hostname === 'eutils.ncbi.nlm.nih.gov' && url.pathname.endsWith('/esummary.fcgi')) {
    return url.searchParams.get('db') === 'pubmed'
      ? json({ result: { uids: ['98765432'], '98765432': pubmedSummary } })
      : json({ result: { uids: ['2468'], '2468': pmcSummary } });
  }

  if (url.hostname === 'archive.org' && url.pathname === '/advancedsearch.php') {
    return json({ response: { docs: archiveDoc(url.searchParams.get('q') || '') } });
  }
  if (url.hostname === 'archive.org' && url.pathname === '/metadata/item-unknown') {
    return json({ metadata: { title: 'Unknown Rights', restricted: false }, files: [{ name: 'item-unknown_djvu.txt' }] });
  }
  if (url.hostname === 'archive.org' && url.pathname === '/metadata/item-restricted') {
    return json({ metadata: { title: 'Restricted Rights', rights: 'CC BY 4.0', licenseurl: 'https://creativecommons.org/licenses/by/4.0/', restricted: ' TrUe ' }, files: [{ name: 'item-restricted_djvu.txt' }] });
  }
  if (url.hostname === 'archive.org' && url.pathname === '/metadata/item-access-restricted') {
    return json({ metadata: { title: 'Access Restricted', rights: 'CC BY 4.0', 'access-restricted-item': 'TRUE' }, files: [{ name: 'item-access-restricted_djvu.txt' }] });
  }
  if (url.hostname === 'archive.org' && url.pathname === '/metadata/item-open') {
    return json({ metadata: { title: 'Open Rights', rights: 'CC BY 4.0', licenseurl: 'https://creativecommons.org/licenses/by/4.0/' }, files: [{ name: 'item-open_djvu.txt' }] });
  }
  if (url.hostname === 'archive.org' && url.pathname === '/download/item-open/item-open_djvu.txt') {
    return new Response('Title: Open Rights\nAuthor: Test Author\n\nThis is a sufficiently long paragraph of licensed OCR text for an offline integration test.', { status: 200 });
  }

  if (url.hostname === 'www.gutenberg.org' && url.pathname === '/ebooks/search.opds/') {
    assert.ok(['alice', 'source-id-collision'].includes(url.searchParams.get('query') || ''));
    assert.equal(url.searchParams.has('search_term'), false);
    return new Response(gutenbergFeed('Alice Fixture', false), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
  }
  if (url.hostname === 'www.gutenberg.org' && url.pathname === '/ebooks/11.opds') {
    return new Response(gutenbergFeed('Alice Fixture', true, true), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
  }
  if (url.hostname === 'www.gutenberg.org' && url.pathname === '/files/11/11-0.txt') {
    return new Response(gutenbergText, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return new Response('unmocked network request blocked by test', { status: 599 });
}) as typeof fetch;

function assertUnsupported(response: { status: string; reason?: string }) {
  assert.equal(response.status, 'unsupported');
  assert.ok(response.reason);
}

async function main() {
  clearLibraryConnectorCache();
  const oldOpenitiToggle = process.env.EARTH_ONE_LIBRARY_OPENITI_ENABLED;
  process.env.EARTH_ONE_LIBRARY_OPENITI_ENABLED = 'true';
  try {
    const openiti = new OpenITIConnector();
    const openitiResults = await searchLibrary('ابن خلدون', { sources: ['openiti'], limit: 5 });
    assert.equal(openitiResults.sources[0].status, 'ok');
    assert.equal(openitiResults.results.length, 2);
    const ibnKhaldun = openitiResults.results[0];
    assert.equal(ibnKhaldun.title, 'مقدمة ابن خلدون');
    assert.equal(ibnKhaldun.author, 'ابن خلدون');
    assert.ok(ibnKhaldun.authors?.includes('Ibn Khaldun'));
    assert.equal(ibnKhaldun.year, undefined, 'author death date is not misrepresented as publication year');
    assert.equal((ibnKhaldun.metadata as any)?.authorDeathDate, '0808');
    assert.equal(ibnKhaldun.language, 'ar');
    assert.equal(ibnKhaldun.rights, RightsCategory.METADATA_ONLY);
    assert.equal(ibnKhaldun.canImport, false);
    assert.equal(ibnKhaldun.sourceUrl, 'https://raw.githubusercontent.com/OpenITI/0748AH/master/data/0748AH.Abd-al-Rahman-Ibn-Khaldun.Kitab_al-Ibar.mARkdown');
    assert.equal(ibnKhaldun.providerFullTextUrl, ibnKhaldun.sourceUrl);
    assert.equal(ibnKhaldun.textUrl, undefined, 'OpenITI provenance links must not be exposed as importable in-site text URLs');
    assert.equal(openitiResults.results[1].sourceUrl, 'https://kitab-project.org/explore', 'untrusted record URLs are never promoted to clickable source links');
    assert.equal(openitiResults.results[1].providerFullTextUrl, undefined);
    const openitiRequest = new URL(requests.find(url => url.includes('kitab-metadata-api.azurewebsites.net/'))!);
    assert.equal(openitiRequest.pathname, '/2025.1.9/version/all/');
    assert.equal(openitiRequest.searchParams.get('search'), 'ابن خلدون');
    assert.equal((await openiti.getBook({ record: ibnKhaldun })).data?.id, ibnKhaldun.id);
    assertUnsupported(await openiti.getFullText());
    assertUnsupported(await openiti.getDownloadLinks());
    assert.equal(openiti.getSourceInformation().data?.websiteUrl, 'https://kitab-project.org/explore');
  } finally {
    if (oldOpenitiToggle === undefined) delete process.env.EARTH_ONE_LIBRARY_OPENITI_ENABLED;
    else process.env.EARTH_ONE_LIBRARY_OPENITI_ENABLED = oldOpenitiToggle;
  }

  const noorResults = await searchLibrary('ابن خلدون', { sources: ['noorbook'], limit: 5 });
  assert.equal(noorResults.sources[0].status, 'ok');
  assert.equal(noorResults.results.length, 1);
  assert.equal(noorResults.results[0].title, 'مقدمة ابن خلدون');
  assert.equal(noorResults.results[0].rights, RightsCategory.METADATA_ONLY);
  assert.equal(noorResults.results[0].canImport, false);

  const islamwebResults = await searchLibrary('ابن خلدون', { sources: ['islamweb'], limit: 5 });
  assert.equal(islamwebResults.sources[0].status, 'ok');
  assert.equal(islamwebResults.results.length, 1);
  assert.equal(islamwebResults.results[0].sourceUrl, 'https://www.islamweb.net/ar/library/content/3/84/index.php');
  assert.equal(islamwebResults.results[0].canImport, false);

  const qdlResults = await searchLibrary('ابن خلدون', { sources: ['qdl'], limit: 5 });
  assert.equal(qdlResults.sources[0].status, 'ok');
  assert.equal(qdlResults.results.length, 1);
  assert.equal(qdlResults.results[0].title, 'Manuscript of Ibn Khaldun');
  assert.equal(qdlResults.results[0].canImport, false);

  const alwaraq = getLibraryConnector('alwaraq');
  assert.ok(alwaraq);
  const alwaraqResults = await searchLibrary('ابن خلدون', { sources: ['alwaraq'], limit: 5 });
  assert.equal(alwaraqResults.sources[0].status, 'ok');
  assert.equal(alwaraqResults.results.length, 1);
  assert.equal(alwaraqResults.results[0].title, 'مقدمة ابن خلدون');
  assert.equal(alwaraqResults.results[0].externalId, '/Core/SearchServlet/searchone?docid=3269');
  assert.equal(alwaraqResults.results[0].rights, RightsCategory.METADATA_ONLY);
  assert.equal(alwaraqResults.results[0].canImport, false);

  const asfar = new AsfarConnector();
  const asfarResults = await asfar.search('ابن خلدون', 5);
  assert.equal(asfarResults.status, 'ok');
  assert.equal(asfarResults.data?.length, 1);
  assert.equal(asfarResults.data?.[0].title, 'مقدمة ابن خلدون');
  assert.equal(asfarResults.data?.[0].sourceUrl, 'https://archive.org/details/asfar-archive-001');
  assert.equal(asfarResults.data?.[0].canImport, false);
  assert.equal(asfarResults.data?.[0].downloadLinks?.length, 0);
  assertUnsupported(await asfar.getDownloadLinks({ id: 'asfar-archive-001:1' }));

  const openLibrary = new OpenLibraryConnector();
  const olResults = await openLibrary.search('example');
  assert.equal(olResults.status, 'ok');
  assert.equal(olResults.data?.length, 2, 'similar titles with distinct identifiers remain separate');
  assert.equal(olResults.data?.[0].rightsClassification, RightsCategory.OPEN_ACCESS, 'Open Library public access is not treated as a reuse license');
  assert.equal(olResults.data?.[0].canImport, false);
  assert.equal(olResults.data?.[0].availability, 'provider-full-view');
  assert.equal(olResults.data?.[1].rights, RightsCategory.UNKNOWN);
  assert.equal(olResults.data?.[0].sourceUrl, 'https://openlibrary.org/works/OL1W');
  assert.match(requests.find(url => url.includes('openlibrary.org/search.json')) || '', /fields=/, 'explicit Open Library schema fields are requested');
  const borrowableEdition = await openLibrary.search('borrowable', 1);
  assert.equal(borrowableEdition.data?.[0].rights, RightsCategory.BORROWABLE);
  assert.equal(borrowableEdition.data?.[0].availability, 'provider-borrowable');
  assert.equal(borrowableEdition.data?.[0].canImport, false, 'borrowability never enables local copying');
  assert.match(borrowableEdition.data?.[0].rightsNote || '', /not a reuse license/i);
  const publicEdition = await openLibrary.search('public-access', 1);
  assert.equal(publicEdition.data?.[0].rights, RightsCategory.OPEN_ACCESS);
  assert.equal(publicEdition.data?.[0].canImport, false);
  assertUnsupported(await openLibrary.getAvailability({}));
  assertUnsupported(await openLibrary.getFullText({ id: '/works/OL1W' }));
  assertUnsupported(await openLibrary.getDownloadLinks({}));
  await testGoogleBooks();
  await testEuropeana();
  await testFreeAcademicConnectors();

  const shamela = new ShamelaConnector();
  const shamelaCallCount = shamelaCalls.length;
  assertUnsupported(await shamela.search('Ibn Khaldun'));
  assert.equal(shamelaCalls.length, shamelaCallCount, 'non-Arabic queries are not sent to the Arabic-only connector');
  const unsupportedAggregate = await searchLibrary('Ibn Khaldun', { sources: ['shamela'] });
  assert.equal(unsupportedAggregate.sources[0].status, 'unsupported', 'unmatched language is reported as unsupported, not as an empty successful search');
  assert.equal(unsupportedAggregate.results.length, 0);
  const shamelaResults = await shamela.search('ابن خلدون', 5);
  assert.equal(shamelaResults.status, 'ok');
  assert.equal(shamelaResults.data?.length, 2, 'multiple citation pages in one book collapse to one book result');
  assert.equal(shamelaResults.data?.[0].title, 'مقدمة ابن خلدون');
  assert.equal(shamelaResults.data?.[0].author, 'ابن خلدون');
  assert.equal(shamelaResults.data?.[0].sourceUrl, 'https://shamela.ws/book/123/45');
  assert.equal(shamelaResults.data?.[0].rights, RightsCategory.UNKNOWN);
  assert.equal(shamelaResults.data?.[0].canImport, false);
  assert.equal(shamelaResults.data?.[0].description, '', 'search preview text is discarded');
  assert.equal(shamelaResults.data?.[0].providerFullTextUrl, undefined);
  assert.equal(JSON.stringify(shamelaResults.data).includes('PRIVATE FULL TEXT'), false, 'book text from MCP is never returned');
  assert.equal(shamelaCalls[0].method, 'tools/call');
  assert.equal(shamelaCalls[0].params.name, 'shamela_find');
  assert.deepEqual(shamelaCalls[0].params.arguments.keywords, ['ابن خلدون']);
  const shamelaMetadata = await shamela.getBook({ id: shamelaResults.data?.[0].id });
  assert.equal(shamelaMetadata.data?.sourceUrl, 'https://shamela.ws/book/123/45');
  assertUnsupported(await shamela.getAvailability({ id: '123/45' }));
  assertUnsupported(await shamela.getFullText({ id: '123/45' }));
  assertUnsupported(await shamela.getDownloadLinks({ id: '123/45' }));
  assert.equal((await shamela.getBook({ id: '../unsafe' })).status, 'error');
  const shamelaInfo = shamela.getSourceInformation();
  assert.equal(shamelaInfo.data?.authentication, 'none');
  assert.equal(shamelaInfo.data?.apiUrl, 'https://mcp.shamela.ws');

  const gutenberg = new GutenbergConnector();
    const gutenbergResults = await gutenberg.search('alice');
    assert.equal(gutenbergResults.status, 'ok');
    assert.equal(gutenbergResults.data?.[0].rights, RightsCategory.PUBLIC_DOMAIN);
    assert.equal(gutenbergResults.data?.[0].externalId, '11');
    assert.equal(gutenbergResults.data?.[0].language, 'en', 'Gutenberg language is read from a namespaced OPDS field');
    assert.equal(gutenbergResults.data?.[0].textUrl, undefined, 'search feed may only include metadata and a book ID');
  assert.equal(gutenbergResults.data?.[0].canImport, true);
  assert.equal(gutenbergResults.data?.[0].availability, 'verify-official-opds');
  assert.match(gutenbergResults.data?.[0].rightsNote || '', /U\.S\./);
  const gutenbergMetadata = await gutenberg.getMetadata({ id: '11' });
  assert.equal(gutenbergMetadata.status, 'ok');
  assert.equal(gutenbergMetadata.data?.title, 'Alice Fixture');
  assert.equal(gutenbergMetadata.data?.textUrl, 'https://www.gutenberg.org/files/11/11-0.txt');
  assert.equal(gutenbergMetadata.data?.epubUrl, 'https://www.gutenberg.org/ebooks/11.epub.images');
  const gutenbergFullText = await gutenberg.getFullText({ id: '11' });
  assert.equal(gutenbergFullText.status, 'ok');
  assert.ok((gutenbergFullText.data?.chapters.length ?? 0) >= 1);
  assert.equal((await gutenberg.getFullText({ id: '../11' })).status, 'error');

  const archive = new InternetArchiveConnector();
  const unknown = await archive.getBook({ identifier: 'item-unknown' });
  assert.equal(unknown.status, 'ok');
  assert.equal(unknown.data?.rights, RightsCategory.UNKNOWN);
  assert.equal(unknown.data?.canImport, false);
  assertUnsupported(await archive.getFullText({ identifier: 'item-unknown' }));
  assertUnsupported(await archive.getDownloadLinks({ identifier: 'item-unknown' }));
  for (const identifier of ['item-restricted', 'item-access-restricted']) {
    const restricted = await archive.getBook({ identifier });
    assert.equal(restricted.data?.rights, RightsCategory.UNKNOWN, `${identifier} rights remain unknown despite a CC license when restricted`);
    assert.equal(restricted.data?.canImport, false, `${identifier} cannot be imported`);
    assertUnsupported(await archive.getFullText({ identifier }));
  }
  for (const query of ['rights-conflict-pd', 'rights-conflict-license']) {
    const conflict = await archive.search(query, 1);
    assert.equal(conflict.data?.[0].rights, RightsCategory.UNKNOWN, `${query} contradictory rights fail closed`);
    assert.equal(conflict.data?.[0].canImport, false, `${query} cannot enable local import`);
  }
  const openRecord = await archive.getBook({ identifier: 'item-open' });
  assert.equal(openRecord.data?.rights, RightsCategory.OPEN_LICENSE);
  assert.equal(openRecord.data?.licenseUrl, 'https://creativecommons.org/licenses/by/4.0/');
  const openText = await archive.getFullText({ identifier: 'item-open' });
  assert.equal(openText.status, 'ok');
  assert.ok((openText.data?.chapters.length ?? 0) >= 1);
  const openLinks = await archive.getDownloadLinks({ identifier: 'item-open' });
  assert.equal(openLinks.status, 'ok');
  assert.equal(openLinks.data?.length, 1);
  assert.equal((await archive.getFullText({ identifier: '../item-open' })).status, 'error');

  const exactDuplicate = await searchLibrary('same', { sources: ['openlibrary', 'archive'], limit: 10 });
  assert.equal(exactDuplicate.results.length, 1, 'equivalent, checksum-valid ISBN-10/13 identifiers are merged');
  assert.equal(exactDuplicate.results[0].alternateSources?.[0].source, 'archive');
  assert.deepEqual(exactDuplicate.results[0].isbn, [sameIsbn, '0306406152'], 'both provider ISBN forms are retained');
  const duplicateSourceId = await searchLibrary('same-source-id', { sources: ['openlibrary'], limit: 10 });
  assert.equal(duplicateSourceId.results.length, 1, 'exact duplicate IDs within one source are merged');
  const invalidIsbn = await searchLibrary('invalidisbn', { sources: ['openlibrary', 'archive'], limit: 10 });
  assert.equal(invalidIsbn.results.length, 2, 'invalid ISBN checksums cannot trigger a merge');
  const sourceIdCollision = await searchLibrary('source-id-collision', { sources: ['archive', 'gutenberg'], limit: 10 });
  assert.equal(sourceIdCollision.results.length, 2, 'source IDs are namespaced and never merge across providers by themselves');
  const separateEditions = await searchLibrary('different-editions', { sources: ['openlibrary'], limit: 10 });
  assert.equal(separateEditions.results.length, 2, 'distinct ISBN editions with identical titles remain separate');
  assert.equal(separateEditions.results[0].title, separateEditions.results[1].title);
  const sameWorkDifferentEditions = await searchLibrary('same-work-different-edition-id', { sources: ['openlibrary'], limit: 10 });
  assert.equal(sameWorkDifferentEditions.results.length, 2, 'same source work ID cannot collapse edition records with disjoint valid ISBNs');
  const academicDuplicates = await searchLibrary('same', { sources: ['openalex', 'crossref', 'pubmed'], limit: 3 });
  assert.equal(academicDuplicates.results.length, 1, 'DOI URL, case, and bare DOI forms deduplicate exactly');
  const archiveSearchUrl = new URL(requests.find(url => url.includes('archive.org/advancedsearch.php') && new URL(url).searchParams.get('q')?.includes('title:"same"'))!);
  assert.equal(archiveSearchUrl.searchParams.get('q'), '(title:"same" OR creator:"same" OR identifier:"same") AND mediatype:texts');
  const similar = await searchLibrary('example', { sources: ['openlibrary'], limit: 10 });
  assert.equal(similar.results.length, 2, 'similar titles are not fuzzy-merged');

  const oldToggle = process.env.EARTH_ONE_LIBRARY_OPENLIBRARY_ENABLED;
  process.env.EARTH_ONE_LIBRARY_OPENLIBRARY_ENABLED = 'false';
  assert.equal(isLibraryConnectorEnabled('openlibrary'), false);
  const disabled = await searchLibrary('example', { sources: ['openlibrary'] });
  assert.equal(disabled.results.length, 0);
  assert.equal(disabled.sources[0].status, 'disabled');
  if (oldToggle === undefined) delete process.env.EARTH_ONE_LIBRARY_OPENLIBRARY_ENABLED;
  else process.env.EARTH_ONE_LIBRARY_OPENLIBRARY_ENABLED = oldToggle;

  for (const id of ['openlibrary', 'archive', 'gutenberg', 'googlebooks', 'europeana', 'wikisource', 'ar_wikisource', 'openalex', 'crossref', 'arxiv', 'europepmc', 'pmc', 'pubmed', 'shamela', 'asfar', 'openiti'] as const) {
    assert.ok(getLibraryConnector(id));
  }
  console.log('library connector offline tests: PASS');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  globalThis.fetch = originalFetch;
});
