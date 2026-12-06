const mongoose = require('mongoose');
const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');
const { ReviewsService } = require('../dist/reviews/reviews.service');
const { ReviewSchema } = require('../dist/reviews/review.schema');

const count = Number(process.env.BENCH_REVIEWS || 10000);
const pageSize = 30;
const samples = 40;
const uri = process.env.BENCH_MONGO_URI || 'mongodb://127.0.0.1:27017';

function percentile(timings, ratio) {
  return [...timings].sort((a, b) => a - b)[Math.ceil(timings.length * ratio) - 1];
}

async function measure(read) {
  const ms = [];
  let bytes = 0;
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    bytes = Buffer.byteLength(JSON.stringify(await read()));
    ms.push(performance.now() - start);
  }
  return { p50Ms: +percentile(ms, 0.5).toFixed(2), p95Ms: +percentile(ms, 0.95).toFixed(2), bytes };
}

async function main() {
  const connection = await mongoose.createConnection(uri, {
    dbName: 'socialbook_benchmark_' + randomUUID(),
    serverSelectionTimeoutMS: 5000,
  }).asPromise();
  try {
    const model = connection.model('Review', ReviewSchema);
    await model.init();
    for (let base = 0; base < count; base += 500) {
      const documents = Array.from({ length: Math.min(500, count - base) }, (_, index) => {
        const id = base + index;
        return {
          user: 'reader-' + id % 500,
          book: 'Book ' + id % 2000,
          review: 'Synthetic review text for the course benchmark.'.repeat(6),
          genre: 'Fiction',
          status: 'review',
          rating: 1 + id % 5,
          created_at: new Date(1704067200000 + id * 1000),
        };
      });
      await model.collection.insertMany(documents);
    }
    const reviews = new ReviewsService(model);
    const baseline = () => reviews.findAll();
    const paged = () => reviews.findFeedPage(undefined, pageSize);
    await baseline();
    await paged();

    const scan = await model.find().lean().explain('executionStats');
    const page = await model.find().sort({ _id: -1 }).limit(pageSize + 1).lean().explain('executionStats');
    const first = await paged();
    const second = await reviews.findFeedPage(first[pageSize - 1]._id.toString(), pageSize);
    if (second.some((review) => first.slice(0, pageSize).some((item) => item._id.equals(review._id)))) {
      throw new Error('Feed pages overlap');
    }

    console.log(JSON.stringify({
      reviewCount: count, pageSize, samples, node: process.version,
      baseline: { ...(await measure(baseline)), documentsExamined: scan.executionStats.totalDocsExamined },
      bounded: {
        ...(await measure(paged)),
        documentsExamined: page.executionStats.totalDocsExamined,
        indexKeysExamined: page.executionStats.totalKeysExamined,
      },
    }, null, 2));
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
