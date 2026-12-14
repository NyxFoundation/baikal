FROM ubuntu@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git zstd build-essential \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fL https://github.com/leanprover/lean4/releases/download/v4.35.0/lean-4.35.0-linux.tar.zst -o /tmp/lean.tar.zst \
    && echo '7289597a44543246c9227b8cae501767e095ce17f6d448b95fc4a8dc97268f6d  /tmp/lean.tar.zst' | sha256sum -c - \
    && mkdir /opt/lean && tar --zstd -xf /tmp/lean.tar.zst --strip-components=1 -C /opt/lean && rm /tmp/lean.tar.zst
ENV PATH="/opt/lean/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
RUN git -c credential.helper= clone https://github.com/NyxFoundation/mashu.git /opt/project \
    && cd /opt/project && git checkout --detach 00c87ca7b20c3a8e019c56171794669c3b223bd9 \
    && programs/quic-encode-rv64/verify.sh
COPY Score.lean /opt/project/programs/quic-encode-rv64/verifier/lean/Mashu/Quic/Score.lean
RUN cd /opt/project/programs/quic-encode-rv64/verifier && lake build +Mashu.Quic.Score \
    && chmod -R a+rX /opt/project
WORKDIR /work
USER 65534:65534
