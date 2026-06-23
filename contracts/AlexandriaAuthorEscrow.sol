// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract AlexandriaAuthorEscrow {
    address public owner;
    bool public paused;

    mapping(address => uint256) private balances;

    event Deposited(address indexed author, uint256 amount);
    event Withdrawn(address indexed author, uint256 amount);
    event Released(address indexed author, address indexed recipient, uint256 amount, string reason);
    event Paused(address indexed by);
    event Unpaused(address indexed by);
    event OwnershipTransferred(address indexed oldOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "not_owner");
        _;
    }

    modifier whenNotPaused() {
        require(!paused, "paused");
        _;
    }

    constructor() {
        owner = msg.sender;
        paused = false;
    }

    receive() external payable {
        deposit();
    }

    function deposit() public payable whenNotPaused {
        require(msg.value > 0, "zero_deposit");
        balances[msg.sender] += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external whenNotPaused {
        require(amount > 0, "zero_withdrawal");
        require(balances[msg.sender] >= amount, "insufficient_balance");

        balances[msg.sender] -= amount;

        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        require(ok, "transfer_failed");

        emit Withdrawn(msg.sender, amount);
    }

    function releaseFromAuthor(
      address author,
      address payable recipient,
      uint256 amount,
      string calldata reason
    )
    external
    onlyOwner
    whenNotPaused
    {
      require(author != address(0), "zero_author");
      require(recipient != address(0), "zero_recipient");
      require(amount > 0, "zero_amount");
      require(balances[author] >= amount, "insufficient_balance");

      balances[author] -= amount;

      (bool ok, ) = recipient.call{value: amount}("");
      require(ok, "transfer_failed");

      emit Released(author, recipient, amount, reason);
    }

    function availableBalanceOf(address author)
      external
      view
      returns (uint256)
    {
      return balances[author];
    }

    function balanceOf(address author) external view returns (uint256) {
        return balances[author];
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "zero_owner");
        address oldOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(oldOwner, newOwner);
    }
}
