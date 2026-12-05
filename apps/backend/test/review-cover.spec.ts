import 'reflect-metadata';
import { ReviewsService } from '../src/reviews/reviews.service';

// A synthetic image header, not a complete PNG file. The current validator reads dimensions only.
function pngHeader(width: number, height: number): ArrayBuffer {
  const data = new Uint8Array(24);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(data.buffer);
  view.setUint32(16, width); view.setUint32(20, height);
  return data.buffer;
}

describe('ReviewsService cover validation', () => {
  const url = 'https://example.com/cover.png';
  let service: ReviewsService;
  let fetchMock: jest.SpyInstance;
  beforeEach(() => {
    service = new ReviewsService({} as never);
    fetchMock = jest.spyOn(globalThis, 'fetch');
    fetchMock.mockRejectedValue(new Error('Unexpected request'));
  });
  afterEach(() => fetchMock.mockRestore());
  it.each(['not a URL', 'file:///tmp/cover.png', 'ftp://example.com/cover.png'])('rejects an invalid or unsupported URL %s without fetching', async invalid => {
    expect(await service.isCoverValid(invalid, 24, 2)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('rejects a non-image content type', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { headers: { 'content-type': 'text/html' } }));
    expect(await service.isCoverValid(url, 24, 2)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('rejects a GIF content type', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { headers: { 'content-type': 'image/gif' } }));
    expect(await service.isCoverValid(url, 24, 2)).toBe(false);
  });
  it('rejects a cover that is too small according to HEAD', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { headers: { 'content-type': 'image/png', 'content-length': '10' } }));
    expect(await service.isCoverValid(url, 24, 2)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('falls back to GET and accepts a header with adequate dimensions', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 405 }));
    fetchMock.mockResolvedValueOnce(new Response(pngHeader(100, 200), { headers: { 'content-type': 'image/png' } }));
    expect(await service.isCoverValid(url, 24, 2)).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(1, url, expect.objectContaining({ method: 'HEAD' }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, url, expect.objectContaining({ method: 'GET' }));
  });
  it('rejects inadequate image dimensions', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 405 }));
    fetchMock.mockResolvedValueOnce(new Response(pngHeader(1, 200), { headers: { 'content-type': 'image/png' } }));
    expect(await service.isCoverValid(url, 24, 2)).toBe(false);
  });
  it('rejects unrecognized image data', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 405 }));
    fetchMock.mockResolvedValueOnce(new Response(new ArrayBuffer(24), { headers: { 'content-type': 'image/png' } }));
    expect(await service.isCoverValid(url, 24, 2)).toBe(false);
  });
  it('rejects insufficient bytes from GET', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 405 }));
    fetchMock.mockResolvedValueOnce(new Response(new ArrayBuffer(8), { headers: { 'content-type': 'image/png' } }));
    expect(await service.isCoverValid(url, 24, 2)).toBe(false);
  });
  it('rejects when both network attempts fail', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await service.isCoverValid(url, 24, 2)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.todo('blocks private-network targets and unsafe redirects before fetching user-supplied URLs');
});
