// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Test doubles for QoreChain's PQC precompiles, placed at 0x0a01 and 0x0a02 in
// the test chain. Solidity cannot verify ML-DSA-87 itself, so the verify mock
// only accepts (pubkey, signature, message) triples the test has already
// verified with a real ML-DSA-87 implementation. Because the contract rebuilds
// `message` on its own, a triple only matches if the contract and the test
// produce exactly the same bytes.

contract MockPqcVerify {
    mapping(bytes32 => bool) public valid;

    function allow(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external {
        valid[keccak256(abi.encode(pubkey, signature, message))] = true;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        return valid[keccak256(abi.encode(pubkey, signature, message))];
    }
}

contract MockPqcStatus {
    struct Key { bool registered; uint8 alg; bytes pubkey; bool proven; }
    mapping(address => Key) internal keys;
    // The SDK documents three return values; the live precompile returns four.
    bool public threeValues;

    function set(address account, uint8 alg, bytes calldata pubkey, bool proven) external {
        keys[account] = Key(true, alg, pubkey, proven);
    }

    function clear(address account) external { delete keys[account]; }

    function setThreeValues(bool v) external { threeValues = v; }

    fallback(bytes calldata input) external returns (bytes memory) {
        require(bytes4(input[:4]) == bytes4(keccak256("pqcKeyStatus(address)")), "unknown selector");
        address account = abi.decode(input[4:], (address));
        Key storage k = keys[account];
        if (threeValues) return abi.encode(k.registered, k.alg, k.pubkey);
        return abi.encode(k.registered, k.alg, k.pubkey, k.proven);
    }
}
