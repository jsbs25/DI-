import assert from 'node:assert/strict';
import { AsfarConnector, OpenITIConnector, RightsCategory } from '../server/integrations/libraries/index.ts';

async function main() {
  process.env.EARTH_ONE_LIBRARY_OPENITI_ENABLED = 'true';

  const openiti = await new OpenITIConnector().search('ابن خلدون', 5);
  assert.equal(openiti.status, 'ok', `OpenITI live search failed: ${openiti.reason || 'unknown error'}`);
  assert.ok((openiti.data?.length || 0) > 0, 'OpenITI live search returned no Ibn Khaldun catalogue records.');
  for (const record of openiti.data || []) {
    assert.equal(record.source, 'openiti');
    assert.equal(record.rights, RightsCategory.METADATA_ONLY);
    assert.equal(record.canImport, false, 'OpenITI text rights must not be inferred from catalogue presence.');
    assert.ok(record.sourceUrl.startsWith('https://'), 'OpenITI source links must use HTTPS.');
    if (record.providerFullTextUrl) {
      const host = new URL(record.providerFullTextUrl).hostname;
      assert.ok(host === 'github.com' || host === 'raw.githubusercontent.com', 'OpenITI text links must stay within the official GitHub organization.');
    }
  }

  const asfar = await new AsfarConnector().search('محمد', 5);
  assert.equal(asfar.status, 'ok', `Asfar live search failed: ${asfar.reason || 'unknown error'}`);
  assert.ok((asfar.data?.length || 0) > 0, 'Asfar live search returned no records for a common Arabic term.');
  for (const record of asfar.data || []) {
    assert.equal(record.source, 'asfar');
    assert.equal(record.rights, RightsCategory.METADATA_ONLY);
    assert.equal(record.canImport, false, 'Asfar page discovery must never imply the source scan is reusable.');
    assert.ok(record.sourceUrl.startsWith('https://'), 'Asfar source links must use HTTPS.');
    if (record.providerFullTextUrl) {
      const host = new URL(record.providerFullTextUrl).hostname;
      assert.ok(host === 'archive.org' || host.endsWith('.archive.org'), 'Asfar source links must stay on Archive.org.');
    }
  }

  console.log(`Arabic source live smoke: PASS (OpenITI ${openiti.data?.length || 0} results; Asfar ${asfar.data?.length || 0} results; metadata-only rights preserved).`);
}

main().catch(error => {
  console.error('Arabic source live smoke failed:', error);
  process.exitCode = 1;
});
