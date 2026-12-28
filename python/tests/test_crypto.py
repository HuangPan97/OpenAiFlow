from aiflow_ai.crypto import decrypt, encrypt, mask_secret

KEY = "a" * 64
# 与 tests/crypto.test.mjs 共享：由 Node.js AES-256-GCM 生成的固定向量
NODE_VECTOR = "v1.AQIDBAUGBwgJCgsM.bcKsnIYNPnyD9q4+uSR1zg==.0VNRP13OIowrWGyFrtYGv1xgs9aOAm0="


def test_decrypt_node_vector():
    assert decrypt(NODE_VECTOR, KEY) == "sk-test1234567890abcdef"


def test_roundtrip():
    for value in ["sk-1234567890abcd", "密码@123!中文", "", "x" * 10000]:
        payload = encrypt(value, KEY)
        assert payload.startswith("v1.")
        assert decrypt(payload, KEY) == value


def test_tamper_detection():
    import pytest
    from cryptography.exceptions import InvalidTag

    payload = encrypt("secret", KEY)
    parts = payload.split(".")
    parts[3] = "AAAA" + parts[3][4:]
    with pytest.raises(InvalidTag):
        decrypt(".".join(parts), KEY)


def test_mask_secret():
    assert mask_secret("sk-1234567890abcd") == "sk-****abcd"
    assert mask_secret("short") == "****"
    assert mask_secret("") == ""
