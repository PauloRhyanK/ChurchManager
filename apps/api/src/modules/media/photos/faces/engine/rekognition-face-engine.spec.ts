import assert from 'node:assert/strict';
import test from 'node:test';
import { FaceEngineBusyError } from './face-engine';
import { RekognitionFaceEngine } from './rekognition-face-engine';

// Nenhum teste chama a AWS: o cliente é falso.
const CFG = { region: 'sa-east-1', accessKeyId: 'x', secretAccessKey: 'x' };
type Input = Record<string, any>;
function stub(reply: (name: string, input: Input) => unknown) {
  const sent: { name: string; input: Input }[] = [];
  return {
    sent,
    send: async (command: unknown) => {
      const { constructor, input } = command as { constructor: { name: string }; input: Input };
      sent.push({ name: constructor.name, input });
      return reply(constructor.name, input);
    },
  };
}
const fail = (name: string) =>
  stub(() => {
    throw Object.assign(new Error(name), { name });
  });

test('indexImage manda bytes, id externo e teto de rostos, e devolve caixa, qualidade e idade', async () => {
  const client = stub(() => ({
    FaceRecords: [
      {
        Face: { FaceId: 'f-1', BoundingBox: { Left: 0.1, Top: 0.2, Width: 0.3, Height: 0.4 }, Confidence: 99.5 },
        FaceDetail: { AgeRange: { Low: 20, High: 30 }, Quality: { Sharpness: 80, Brightness: 70 } },
      },
    ],
  }));
  const faces = await new RekognitionFaceEngine(CFG, client).indexImage('cm-qa-a', Buffer.from('x'), 'foto-1', 20);
  assert.deepEqual(faces, [
    { faceId: 'f-1', box: { left: 0.1, top: 0.2, width: 0.3, height: 0.4 }, confidence: 99.5, sharpness: 80, brightness: 70, ageLow: 20, ageHigh: 30 },
  ]);
  const [{ name, input }] = client.sent;
  assert.deepEqual([name, input.CollectionId, input.ExternalImageId, input.MaxFaces], ['IndexFacesCommand', 'cm-qa-a', 'foto-1', 20]);
  assert.deepEqual([input.DetectionAttributes, Buffer.from(input.Image.Bytes).toString()], [['DEFAULT', 'AGE_RANGE'], 'x']);
});

test('coleção que não existe ou que já existe não é erro; erro de limite vira FaceEngineBusyError', async () => {
  await new RekognitionFaceEngine(CFG, fail('ResourceNotFoundException')).deleteCollection('c');
  await new RekognitionFaceEngine(CFG, fail('ResourceAlreadyExistsException')).createCollection('c');
  for (const name of ['ProvisionedThroughputExceededException', 'ThrottlingException']) {
    await assert.rejects(() => new RekognitionFaceEngine(CFG, fail(name)).inspect(Buffer.from('x')), (e) => e instanceof FaceEngineBusyError);
  }
  await assert.rejects(() => new RekognitionFaceEngine(CFG, fail('AccessDeniedException')).deleteCollection('c'), /AccessDenied/);
});

test('listCollections segue as páginas e devolve só as do prefixo; deleteFaces vazio não chama nada', async () => {
  const client = stub((_n, input) =>
    input.NextToken ? { CollectionIds: ['cm-qa-2'] } : { CollectionIds: ['cm-qa-1', 'cm-prod-1'], NextToken: 'n' },
  );
  const engine = new RekognitionFaceEngine(CFG, client);
  assert.deepEqual(await engine.listCollections('cm-qa-'), ['cm-qa-1', 'cm-qa-2']);
  await engine.deleteFaces('c', []);
  assert.equal(client.sent.length, 2);
});

test('motor que não apagou todos os rostos é erro, para o job tentar de novo', async () => {
  const client = stub(() => ({ DeletedFaces: ['a'], UnsuccessfulFaceDeletions: [{ FaceId: 'b', Reasons: ['ASSOCIATED_TO_AN_EXISTING_USER'] }] }));
  await assert.rejects(() => new RekognitionFaceEngine(CFG, client).deleteFaces('c', ['a', 'b']));
});

test('rosto que o motor já não tem, ou coleção que já foi, conta como apagado', async () => {
  const client = stub(() => ({ UnsuccessfulFaceDeletions: [{ FaceId: 'a', Reasons: ['FACE_NOT_FOUND'] }] }));
  await new RekognitionFaceEngine(CFG, client).deleteFaces('c', ['a']);
  await new RekognitionFaceEngine(CFG, fail('ResourceNotFoundException')).deleteFaces('c', ['a']);
});

test('rosto que o motor viu e não indexou volta sem id: a criança borrada em primeiro plano ainda conta', async () => {
  const detail = (low: number) => ({ BoundingBox: { Left: 0, Top: 0, Width: 0.5, Height: 0.5 }, Confidence: 95, AgeRange: { Low: low, High: low + 4 } });
  const client = stub(() => ({ FaceRecords: [], UnindexedFaces: [{ Reasons: ['LOW_SHARPNESS'], FaceDetail: detail(4) }] }));
  const [face] = await new RekognitionFaceEngine(CFG, client).indexImage('c', Buffer.from('x'), 'foto-1', 20);
  assert.deepEqual([face.faceId, face.ageLow, face.box.width], [undefined, 4, 0.5]);
});
