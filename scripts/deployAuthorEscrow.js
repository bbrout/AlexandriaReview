import "dotenv/config";
import { ethers } from "ethers";
import artifact from "../artifacts/contracts/AlexandriaAuthorEscrow.sol/AlexandriaAuthorEscrow.json" with { type: "json" };

async function main() {
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);
  const wallet = new ethers.Wallet(process.env.DEPLOYER_PRIVATE_KEY, provider);

  console.log("Deploying from:", wallet.address);

  const factory = new ethers.ContractFactory(
    artifact.abi,
    artifact.bytecode,
    wallet
  );

  const contract = await factory.deploy();
  await contract.waitForDeployment();

  const address = await contract.getAddress();

  console.log("AlexandriaAuthorEscrow deployed to:", address);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
