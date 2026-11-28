import test from 'node:test';
import assert from 'node:assert/strict';
import { isInfrastructureDatabase } from '../src/index.js';

test('infrastructure databases include MariaDB system schemas, Roundcube and phpMyAdmin storage', () => {
  for (const name of ['information_schema', 'mysql', 'performance_schema', 'sys', 'roundcube', 'roundcubemail', 'roundcube_sessions', 'phpmyadmin', 'PHPMYADMIN']) {
    assert.equal(isInfrastructureDatabase(name), true, name);
  }
  for (const name of ['app_main', 'wp_site', 'phpmyadmin_app', 'myphpmyadmin', null, 42]) {
    assert.equal(isInfrastructureDatabase(name), false, String(name));
  }
});
