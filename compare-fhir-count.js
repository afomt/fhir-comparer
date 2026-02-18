// compare-patient-resource-counts.js
import axios from "axios";
import fs from "fs";

// -----------------------------
// Fetch resource counts per patient
// -----------------------------
async function fetchResourceCount(baseUrl, patientId, resourceType, auth = null) {
  const url = `${baseUrl}/${resourceType}?patient=${patientId}&_summary=count`;
  const options = {};
  if (auth) options.auth = { username: auth.username, password: auth.password };

  try {
    const resp = await axios.get(url, options);
    return resp.data.total || 0;
  } catch (err) {
    console.error(`Error fetching ${resourceType} count: ${err.message}`);
    return 0;
  }
}

// -----------------------------
// Compare counts across servers
// -----------------------------
async function compareResourceCounts(serverA, serverB, patientId, outputFile, resourceTypes) {
  const results = [];
  results.push(`=== Resource count comparison for Patient/${patientId} ===`);

  for (const type of resourceTypes) {
    const [countA, countB] = await Promise.all([
      fetchResourceCount(serverA.baseUrl, patientId, type, serverA.auth),
      fetchResourceCount(serverB.baseUrl, patientId, type, serverB.auth),
    ]);

    if (countA === countB) {
      results.push(`✅ ${type}: Server A = ${countA}, Server B = ${countB} (MATCH)`);
    } else {
      results.push(`⚠️ ${type}: Server A = ${countA}, Server B = ${countB} (DIFFER)`);
    }
  }

  fs.appendFileSync(outputFile, results.join("\n") + "\n", "utf8");
  console.log(`✅ Resource counts comparison completed. Results in ${outputFile}`);
}

// -----------------------------
// CLI
// -----------------------------
const args = process.argv.slice(2);
if (args.length < 5) {
  console.error("Usage:");
  console.error("  node compare-patient-resource-counts.js <serverAUrl> <username> <password> <serverBUrl> <patientId> <outputFile>");
  process.exit(1);
}

const [serverAUrl, username, password, serverBUrl, patientId, outputFile] = args;

const serverA = { baseUrl: serverAUrl, auth: { username, password } };
const serverB = { baseUrl: serverBUrl, auth: null };

// Resource types to compare
const resourceTypes = [
  "Encounter","Observation","MedicationStatement","MedicationDispense",
  "Procedure","Condition","DiagnosticReport","CarePlan","Medication",
  "Organization","RelatedPerson","ServiceRequest","QuestionnaireResponse"
];

(async () => {
  await compareResourceCounts(serverA, serverB, patientId, outputFile, resourceTypes);
})();
