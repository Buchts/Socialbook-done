import http from 'k6/http';
import { check, sleep } from 'k6';

const base = __ENV.BASE_URL;
const token = __ENV.SOCIALBOOK_TOKEN;
if (!base || !token) throw new Error('Set BASE_URL and SOCIALBOOK_TOKEN for your SocialBook environment');

export const options = {
  stages: [
    { duration: '20s', target: 5 },
    { duration: '30s', target: 20 },
    { duration: '30s', target: 50 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{endpoint:feed}': ['p(95)<300'],
  },
};

export default function () {
  const result = http.get(base + '/api/feed?limit=30', {
    headers: { Authorization: 'Bearer ' + token },
    tags: { endpoint: 'feed' },
  });
  check(result, {
    'feed responds successfully': (r) => r.status === 200,
    'response is bounded': (r) => r.status === 200 && r.json('feed').length <= 30,
  });
  sleep(0.25);
}
