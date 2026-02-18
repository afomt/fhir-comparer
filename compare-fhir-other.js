// compare-patient-encounter-resources.js
import axios from "axios";
import _ from "lodash";
import fs from "fs";

// -----------------------------
// Strip metadata + identifiers
// -----------------------------
function stripMetadata(resource) {
  if (!resource) return null;
  const cloned = _.cloneDeep(resource);
  delete cloned.meta;
  delete cloned.text;
  delete cloned.contained;
  delete cloned.identifier;
  delete cloned.id;
  if (cloned.resourceType === "Observation") delete cloned.effectiveDateTime;
  if (cloned.resourceType === "MedicationStatement") delete cloned.effectiveDateTime;
  return cloned;
}

// -----------------------------
// Deep diff
// -----------------------------
function deepDiff(obj1, obj2, path = "") {
  let changes = {};
  const keys = new Set([...Object.keys(obj1 || {}), ...Object.keys(obj2 || {})]);
  for (const key of keys) {
    const fullPath = path ? `${path}.${key}` : key;
    if (_.isEqual(obj1?.[key], obj2?.[key])) continue;
    if (_.isObject(obj1?.[key]) && _.isObject(obj2?.[key])) {
      Object.assign(changes, deepDiff(obj1[key], obj2[key], fullPath));
    } else {
      changes[fullPath] = { A: obj1?.[key], B: obj2?.[key] };
    }
  }
  return changes;
}

// -----------------------------
// Key properties per resource type
// -----------------------------
const keyPropsByType = {
  Encounter: ["type", "period"],
  Observation: ["category"],
  MedicationStatement: ["reasonCode"],
  MedicationDispense: ["medicationCodeableConcept"],
  Procedure: ["code"],
  Condition: ["code"],
  DiagnosticReport: ["code"],
  CarePlan: ["category"],
  RelatedPerson: ["name"],
  ServiceRequest: ["code"],
  QuestionnaireResponse: ["questionnaire"],
};

// -----------------------------
// Fetch Encounter resources for a patient
// -----------------------------
async function fetchEncounters(baseUrl, patientId, auth = null) {
  const url = `${baseUrl}/Encounter?patient=${patientId}`;
  const options = {};
  if (auth) options.auth = { username: auth.username, password: auth.password };
  const resp = await axios.get(url, options);
  return (resp.data.entry || []).map(e => e.resource);
}

// -----------------------------
// Fetch resources of a type for a patient and filter by encounter
// -----------------------------
async function fetchResourcesForEncounter(baseUrl, patientId, resourceType, encounterId, auth = null) {
  const url = `${baseUrl}/${resourceType}?patient=${patientId}`;
  const options = {};
  if (auth) options.auth = { username: auth.username, password: auth.password };
  const resp = await axios.get(url, options);
  return (resp.data.entry || [])
    .map(e => e.resource)
    .filter(r => r.encounter?.reference?.endsWith(encounterId));
}

// -----------------------------
// Build resource key by key properties
// -----------------------------
function getResourceKeyByProps(resource, type) {
  const keys = keyPropsByType[type] || [];
  return keys.map(k => _.get(resource, k, "unknown")).join("|");
}

// -----------------------------
// Compare resources under matched Encounters
// -----------------------------
async function comparePatientResourcesByEncounter(serverA, serverB, patientId, outputFile) {
  const results = [];
  results.push(`=== Comparing resources for Patient/${patientId} ===`);

  // Fetch Encounters from both servers
  const [encountersA, encountersB] = await Promise.all([
    fetchEncounters(serverA.baseUrl, patientId, serverA.auth),
    fetchEncounters(serverB.baseUrl, patientId, serverB.auth),
  ]);

  // Match Encounters by type + period (date only)
  for (const encA of encountersA) {
    const encKeyA = `${encA.type?.[0]?.coding?.[0]?.code || "unknown"}|${encA.period?.start?.split("T")[0]}|${encA.period?.end?.split("T")[0]}`;
    const encB = encountersB.find(e =>
      (e.type?.[0]?.coding?.[0]?.code || "unknown") === (encA.type?.[0]?.coding?.[0]?.code || "unknown") &&
      (e.period?.start?.split("T")[0] || "") === (encA.period?.start?.split("T")[0] || "") &&
      (e.period?.end?.split("T")[0] || "") === (encA.period?.end?.split("T")[0] || "")
    );

    results.push(`Comparing Encounter ${encKeyA} with Server B...`);
    if (!encB) {
      results.push(`❌ Encounter ${encKeyA} missing on Server B`);
      continue;
    }

    // Resource types to compare
    const resourceTypes = Object.keys(keyPropsByType).filter(t => t !== "Encounter" && t !== "Medication" && t !== "Organization");

    // Compare each resource type under this Encounter
    for (const type of resourceTypes) {
      const [resAList, resBList] = await Promise.all([
        fetchResourcesForEncounter(serverA.baseUrl, patientId, type, encA.id, serverA.auth),
        fetchResourcesForEncounter(serverB.baseUrl, patientId, type, encB.id, serverB.auth),
      ]);

      const indexB = _.groupBy(resBList, r => getResourceKeyByProps(r, type));

      for (const resA of resAList) {
        const key = getResourceKeyByProps(resA, type);
        const resBMatches = indexB[key] || [];

        if (resBMatches.length === 0) {
          results.push(`❌ ${type} ${key} missing on Server B`);
          continue;
        }

        const resB = resBMatches[0];
        const strippedA = stripMetadata(resA);
        const strippedB = stripMetadata(resB);

        if (_.isEqual(strippedA, strippedB)) {
          results.push(`✅ ${type} ${key} identical`);
        } else {
          results.push(`⚠️ ${type} ${key} differs:`);
          results.push(JSON.stringify(deepDiff(strippedA, strippedB), null, 2));
        }
      }
    }
  }

  fs.appendFileSync(outputFile, results.join("\n") + "\n", "utf8");
  console.log(`✅ Patient resources comparison completed. Results in ${outputFile}`);
}

// -----------------------------
// CLI
// -----------------------------
const args = process.argv.slice(2);
if (args.length < 6) {
  console.error("Usage:");
  console.error("  node compare-patient-encounter-resources.js <serverAUrl> <username> <password> <serverBUrl> <patientId> <outputFile>");
  process.exit(1);
}

const [serverAUrl, username, password, serverBUrl, patientId, outputFile] = args;

const serverA = { baseUrl: serverAUrl, auth: { username, password } };
const serverB = { baseUrl: serverBUrl, auth: null };

(async () => {
  await comparePatientResourcesByEncounter(serverA, serverB, patientId, outputFile);
})();
