import { describe, expect, it } from 'vitest';
import { finishedFolders } from './finished';

describe('finishedFolders', () => {
  it('keeps only deliverables, in folder order, and drops empty folders', () => {
    const docs = [
      { kind: 'deliverable', category: 'bank_document' },
      { kind: 'client_upload', category: 'passport' },
      { kind: 'deliverable', category: 'certificate_of_incorporation' },
      { kind: 'deliverable', category: 'other' },
    ];
    expect(finishedFolders(docs).map((f) => [f.name, f.documents.length])).toEqual([
      ['Incorporation', 1],
      ['Bank', 1],
      ['Other', 1],
    ]);
    expect(finishedFolders([docs[1]])).toEqual([]);
  });
});
