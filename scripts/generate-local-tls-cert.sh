#!/usr/bin/env bash
set -euo pipefail

DAYS=${1:-365}
shift || true
DNS_NAMES=("$@")
if [[ ${#DNS_NAMES[@]} -eq 0 ]]; then
    DNS_NAMES=("localhost" "taxi.test")
fi
NORMALIZED_DNS_NAMES=()
for dns_name in "${DNS_NAMES[@]}"; do
    IFS=',' read -ra parts <<< "$dns_name"
    for part in "${parts[@]}"; do
        part="${part//[[:space:]]/}"
        if [[ -n "$part" ]]; then
            NORMALIZED_DNS_NAMES+=("$part")
        fi
    done
done
DNS_NAMES=("${NORMALIZED_DNS_NAMES[@]}")
CERT_DIR="$(cd "$(dirname "$0")/.." && pwd)/lb/nginx/certs"
FULLCHAIN="$CERT_DIR/fullchain.pem"
PRIVKEY="$CERT_DIR/privkey.pem"
SUBJECT="/C=PT/ST=Lisbon/L=Lisbon/O=FCUL/OU=DI/CN=${DNS_NAMES[0]}"
SAN=""
for dns_name in "${DNS_NAMES[@]}"; do
    if [[ -n "$dns_name" ]]; then
        SAN="${SAN:+$SAN,}DNS:$dns_name"
    fi
done
SAN="$SAN,IP:127.0.0.1"

mkdir -p "$CERT_DIR"

if command -v openssl &>/dev/null; then
    openssl req -x509 -nodes -days "$DAYS" -newkey rsa:2048 \
        -keyout "$PRIVKEY" \
        -out "$FULLCHAIN" \
        -subj "$SUBJECT" \
        -addext "subjectAltName=$SAN" \
        -addext "keyUsage=digitalSignature,keyEncipherment" \
        -addext "extendedKeyUsage=serverAuth" 2>/dev/null
elif command -v docker &>/dev/null && docker info &>/dev/null; then
    docker run --rm \
        -v "$CERT_DIR:/certs" \
        nginx:1.25-alpine \
        sh -c "openssl req -x509 -nodes -days $DAYS -newkey rsa:2048 \
            -keyout /certs/privkey.pem -out /certs/fullchain.pem \
            -subj '$SUBJECT' \
            -addext 'subjectAltName=$SAN' \
            -addext 'keyUsage=digitalSignature,keyEncipherment' \
            -addext 'extendedKeyUsage=serverAuth' 2>/dev/null"
else
    echo "Erro: openssl ou docker necessário para gerar o certificado." >&2
    exit 1
fi

if [[ ! -f "$FULLCHAIN" || ! -f "$PRIVKEY" ]]; then
    echo "Erro: certificados não foram criados." >&2
    exit 1
fi

echo "Certificado TLS local criado em $CERT_DIR"
echo "DNS SAN: ${DNS_NAMES[*]}"
echo "Ficheiros: fullchain.pem e privkey.pem"
