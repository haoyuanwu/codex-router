import request from './request.js';

export function discoverExternalModels(baseUrl, config = {}) {
  return request({
    url: '/external-models/discover',
    method: 'post',
    data: { baseUrl },
    timeout: 15_000,
    ...config,
  });
}

export function importExternalModels(baseUrl, models, config = {}) {
  return request({
    url: '/external-models/import',
    method: 'post',
    data: { baseUrl, models },
    timeout: 30_000,
    ...config,
  });
}
