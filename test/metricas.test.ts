import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromFhirServiceRequest, toFhirPatient } from '../src/fhir/mapeadores.js';
import { calcularMetricas } from '../src/metrics/metricas.js';
import type { Baseline } from '../src/tipos.js';

