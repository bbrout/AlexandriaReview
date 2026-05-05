import "dotenv/config";
import "@nomicfoundation/hardhat-ethers";

export default {
  solidity: "0.8.24",
  networks: {
    sepolia: {
      type: "http",   // 👈 REQUIRED NOW
      url: process.env.RPC_URL,
      accounts: process.env.DEPLOYER_PRIVATE_KEY
        ? [process.env.DEPLOYER_PRIVATE_KEY]
        : [],
    },
  },
};
