#!/usr/bin/env python3
"""One-shot HPKE wrapping. Compare the public fingerprint with the boot console."""
import argparse, hashlib, hmac, http.client, secrets, re
from pathlib import Path
from cryptography.hazmat.primitives import hpke, serialization
from cryptography.hazmat.primitives.asymmetric import x25519, ec
from cryptography import x509

HOST='live.ferrix-os.org'
BASE=Path(__file__).resolve().parent
def run():
    parser=argparse.ArgumentParser()
    parser.add_argument('--local',action='store_true')
    parser.add_argument('--fingerprint')
    args=parser.parse_args()
    boot=(BASE/'boot.key').read_bytes()
    activate=(BASE/'activate.key').read_bytes()
    if len(boot)!=32 or len(activate)!=32 or boot==activate or bytes(32) in (boot,activate):
        raise ValueError('invalid provisioning keys')
    def mac(secret,data):
        return hmac.new(secret,data.encode('ascii'),hashlib.sha256).hexdigest()
    def get(path):
        c=http.client.HTTPConnection('127.0.0.1' if args.local else HOST,18088 if args.local else 80,timeout=8)
        try:
            c.request('GET',path,headers={'Host':HOST,'Connection':'close'})
            r=c.getresponse()
            if r.status!=200: raise RuntimeError(f'HTTP {r.status} (boot still pending or already active)')
            return r.read(256).decode('ascii')
        finally: c.close()
    n=secrets.token_hex(16)
    proof,pk=get('/boot/'+n).split('\n')
    if not re.fullmatch('[a-f0-9]{64}',pk) or not hmac.compare_digest(proof,mac(boot,'ferrix-boot-v1\n'+n+'\n'+pk)):
        raise ValueError('Bad boot authentication')
    public=bytes.fromhex(pk)
    fp=hashlib.sha256(public).hexdigest()[:32]
    print('Boot fingerprint',fp,flush=True)
    if not args.fingerprint: return
    if not hmac.compare_digest(fp,args.fingerprint):
        raise ValueError('Boot fingerprint differs from the console')
    src=BASE/'config/live'/HOST
    key=serialization.load_pem_private_key((src/'privkey.pem').read_bytes(),password=None)
    cert=x509.load_pem_x509_certificate((src/'cert.pem').read_bytes())
    if not isinstance(key.curve,ec.SECP384R1) or key.public_key()!=cert.public_key():
        raise ValueError('Unexpected TLS identity')
    suite=hpke.Suite(hpke.KEM.X25519,hpke.KDF.HKDF_SHA256,hpke.AEAD.CHACHA20_POLY1305)
    packet=suite.encrypt(key.private_numbers().private_value.to_bytes(48,'big'),
        x25519.X25519PublicKey.from_public_bytes(public),b'live.ferrix-os.org/tls/v1').hex()
    proof=mac(activate,'ferrix-activate-v1\n'+pk+'\n'+packet)
    if get('/activate/'+packet+'/'+proof)!='accepted': raise RuntimeError('Key refused')
    print('Encrypted transfer accepted. Verify TLS independently.')
if __name__=='__main__': run()
