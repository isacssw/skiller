// The first import of src/cli.ts, so it runs before anything newer than an old Node knows. scripts/build-cli.ts writes
// the same minimum into the package's `engines`.
export const NODE_MINIMUM = 20;

if (Number(process.versions.node.split('.')[0]) < NODE_MINIMUM) {
  console.error(`Skiller needs Node.js ${NODE_MINIMUM} or newer. This is ${process.versions.node}.`);
  process.exit(1);
}
