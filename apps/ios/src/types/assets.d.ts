// Ownership: Metro resolves bundled font files to an asset id.
declare module "*.ttf" {
  const asset: number;
  export default asset;
}
