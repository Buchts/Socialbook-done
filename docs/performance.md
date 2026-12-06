# Feed performance

The original feed loaded every review and serialized the result. With 10,000 synthetic reviews, the original read examined 10,000 documents per request. The new path uses the default ObjectId index and examines 31 for a 30-item page, including one lookahead record.

| Local MongoDB 8.0.10 measurement | Original read | Bounded read |
| --- | ---: | ---: |
| Documents examined | 10,000 | 31 |
| Serialized bytes | 4,542,251 | 13,548 |
| p50 | 554.11 ms | 3.56 ms |
| p95 | 707.64 ms | 5.00 ms |

This run used Windows, Node.js 24.14.0, local MongoDB, 40 sequential samples per variant, and one warm-up read before timing. Timings cover the query and JSON serialization of the database result. The sample also checks that adjacent pages do not overlap. The original collection scan and the amount of data serialized explain the largest cost difference.

## Concurrent HTTP load

The local load generator hit the real NestJS Reviews API and local MongoDB with 10,000 reviews using signed JWTs and a fixture JWKS server. The client, API and database shared the same Windows machine. After warm-up, each stage ran for four seconds with clients issuing requests back to back.

| Concurrent clients | Requests | Requests/s | Errors | p95 |
| ---: | ---: | ---: | ---: | ---: |
| 5 | 3,004 | 751.0 | 0 | 10.74 ms |
| 20 | 3,454 | 863.5 | 0 | 32.17 ms |
| 50 | 3,317 | 829.3 | 0 | 81.35 ms |

Throughput stopped growing after 20 concurrent clients while p95 continued to rise. That indicates contention in this shared-machine setup. The short run and shared client/server machine limit conclusions about which resource saturated first. The Kubernetes run can distinguish application, database and ingress costs using separate processes and dashboard measurements.

## Reproduce the comparison

Run an isolated MongoDB instance and use a disposable database server. The script creates and deletes its own temporary benchmark database.

```powershell
cd apps/backend
npm run build
$env:BENCH_MONGO_URI = 'mongodb://127.0.0.1:27027'
node scripts/benchmark-feed.cjs
node scripts/load-feed-local.cjs
```

## Kubernetes load test

Seed the course test environment with representative synthetic reviews. Use an access token for a demo reader. Point the script at the test deployment and export a k6 report with the following command.

```bash
BASE_URL=https://socialbook.example.org SOCIALBOOK_TOKEN="$TOKEN" k6 run --summary-export=feed-k6.json load-testing/feed.js
```

Record CPU and memory requests/limits, pod count, dataset size, tool version, p50/p95, request error rate, throughput, and Prometheus/Grafana observations. Compare those with the chart's p95 and 5xx metrics. Include a time window with stable traffic before drawing a conclusion about saturation. Cluster load evidence is pending a reachable test deployment.
