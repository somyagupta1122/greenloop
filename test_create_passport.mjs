import { createBackend } from './backend/src/app.mjs';

const backend = createBackend();
await backend.databaseReady();

const user = { id: 'usr-1', name: 'Contractor', email: 'test@example.com', workspaces: ['provider'], activeWorkspace: 'provider' };

// Get a project from dataset
const dataset = backend.datasetService.visible(backend.datasetModel.load(), user);
let projectId = dataset.projects[0]?.id;
if (!projectId) {
  const proj = backend.actionService.execute(user, 'addProjectAction', [{ name: 'Test Site', location: 'Delhi', status: 'active' }]).result;
  projectId = proj.id;
} else {
  backend.datasetModel.assignOwner(projectId, user.id);
}

console.log('Using project ID:', projectId);

try {
  const res = await backend.passportService.createOrUpdatePassport({
    payload: {
      passport: {
        projectId,
        type: 'steel',
        name: 'Mild Steel I-Beams',
        quantityT: 10,
        originalQuantity: 10,
        originalUnit: 'tonnes',
        condition: 'good',
        grade: 'A',
        sectionType: 'ISMB 300',
        dimensions: '6m',
        pricePerT: 42500,
        availableFrom: '2026-11-15',
        evidence: [],
        listingStatus: 'published',
        isQuickPublished: true,
        specifications: { 'Section / Profile': 'ISMB 300' }
      },
      providerAnswers: {
        materialType: 'steel',
        quantityT: 10,
        condition: 'good'
      },
      photos: [],
      documents: []
    },
    user
  });
  console.log('SUCCESS! Passport ID:', res.passport?.id);
} catch (err) {
  console.error('ERROR OCCURRED:', err);
}
