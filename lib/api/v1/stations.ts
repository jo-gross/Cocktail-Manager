/**
 * v1 handler wiring for bar stations: validated, typed ctx → shared controller
 * (which returns the clean DTO).
 */
import { stationsCollectionApiDoc, stationsItemApiDoc } from '@lib/schemas/stations';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import * as stations from '@lib/api/controllers/stations';

export const collectionHandler = defineApiHandlers(stationsCollectionApiDoc.operations, {
  GET: ({ workspace }) => stations.listStations(workspace),
  POST: ({ workspace, user, body }) => stations.createStation(workspace, user, body),
});

export const itemHandler = defineApiHandlers(stationsItemApiDoc.operations, {
  PATCH: ({ workspace, user, params, body }) => stations.updateStation(workspace, user, params.stationId, body),
  DELETE: ({ workspace, user, params }) => stations.deleteStation(workspace, user, params.stationId),
});
